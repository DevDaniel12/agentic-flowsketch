// Usa el Antigravity (`agy`) instalado en el equipo, con la sesión de quien lo usa. Lo comparten FlowSketch y los proyectos creados.
import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, closeSync, constants, openSync, readSync, statSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** Un fallo de Antigravity, explicado para quien lo usa. */
export class FalloAgy extends Error {}

const WINDOWS = process.platform === 'win32'
const MODELO = 'gemini-helium-high'

/** Dice si es un programa de verdad. Un texto o un .cmd no se pueden ejecutar sin shell. */
function esPrograma(ruta: string): boolean {
  try {
    if (!statSync(ruta).isFile()) return false
    accessSync(ruta, constants.X_OK)
    const inicio = Buffer.alloc(2)
    const archivo = openSync(ruta, 'r')
    try { readSync(archivo, inicio, 0, 2, 0) } finally { closeSync(archivo) }
    // «MZ» en Windows. En el resto: un guion con intérprete, ELF o Mach-O.
    return (WINDOWS ? ['4d5a'] : ['2321', '7f45', 'cffa', 'cafe']).includes(inicio.toString('hex'))
  } catch {
    return false
  }
}

function candidatos(carpeta: string): string[] {
  return WINDOWS ? [path.join(carpeta, 'agy.exe')] : [path.join(carpeta, 'agy')]
}

/** Busca `agy`. Un `.cmd` no se ejecuta: hace falta el programa de verdad. */
export function agyInstalado(entorno: NodeJS.ProcessEnv, casa: string): { ruta: string; prefijo: string[] } | undefined {
  const lista = (WINDOWS ? entorno.PATH ?? entorno.Path : entorno.PATH) ?? ''
  const dirs = [...lista.split(path.delimiter).map((d) => d.trim().replace(/^"(.*)"$/, '$1')), path.join(casa, '.local', 'bin')]
  if (entorno.LOCALAPPDATA) dirs.push(path.join(entorno.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'))
  // Una ruta relativa dependería de la carpeta desde la que se abrió FlowSketch.
  const ruta = dirs.filter((d) => path.isAbsolute(d)).flatMap(candidatos).find(esPrograma)
  return ruta ? { ruta, prefijo: [] } : undefined
}

export const SATURADA = 'El servicio de IA está saturado o tiene un fallo. Prueba en unos minutos.'
export const RECHAZADA = 'La IA rechazó esta petición. Prueba a escribirla de otra forma.'
export const CORTADA = 'La respuesta de la IA se cortó porque era demasiado larga. Pide un cambio más pequeño.'

/** Traduce un fallo de Antigravity. El texto original puede llevar rutas o datos de la cuenta: solo va a la terminal. */
function errorDeAgy(texto: string, estado?: number | null): FalloAgy {
  const casos: [boolean, string][] = [
    [/unknown option|unrecognized|invalid model/i.test(texto), /invalid model|not recognized as a known model/i.test(texto) ? 'Tu cuenta de Antigravity no puede usar el modelo elegido. Elige otro modelo.' : 'Tu versión de Antigravity es antigua. Actualízala e inténtalo de nuevo.'],
    [/output token maximum|max_tokens/i.test(texto), CORTADA],
    [/usage policy|content.?policy/i.test(texto), RECHAZADA],
    [estado === 402 || /credit|billing|payment/i.test(texto), 'Tu cuenta de Antigravity no tiene saldo.'],
    [estado === 401 || estado === 403 || /log ?in\b|not logged|api key|oauth|authenticat|unauthorized|sign in/i.test(texto), 'Antigravity no tiene una sesión válida. Ejecuta «agy login» en una terminal e inicia sesión.'],
    [estado === 429 || /\blimit(ing)?\b|\b429\b|quota|rate.?limit/i.test(texto), 'Llegaste al límite de uso de Antigravity. Prueba más tarde.'],
    [(estado ?? 0) >= 500 || /overloaded|high load|server error/i.test(texto), SATURADA],
    [/connect|network|route|socket|proxy|certificate|timed out|timeout|stalled|stream|ENOTFOUND/i.test(texto), 'Antigravity no pudo conectarse. Revisa tu conexión a internet.'],
  ]
  const caso = casos.find(([es]) => es)
  if (!caso) console.error(`Antigravity falló: ${texto.slice(0, 2000)}`)
  return new FalloAgy(caso?.[1] ?? 'Antigravity no pudo responder. El detalle está en la terminal.')
}

/** Detiene el programa y los que haya abierto. */
async function detener(p: ChildProcess): Promise<void> {
  if (p.exitCode !== null || p.signalCode !== null || !p.pid) return
  const salio = new Promise((listo) => p.once('exit', listo))
  if (WINDOWS) {
    // En Windows, terminar un proceso no termina sus hijos.
    await new Promise<void>((listo) => {
      spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
        .on('error', () => listo()).on('close', () => listo())
    })
  }
  p.kill()
  const forzar = setTimeout(() => p.kill('SIGKILL'), 2000)
  await salio
  clearTimeout(forzar)
}

function ejecutar(ruta: string, args: string[], cwd: string, senal?: AbortSignal): Promise<{ codigo: number | null; datos: string; errores: string }> {
  return new Promise((resolver, fallar) => {
    senal?.throwIfAborted()
    const p = spawn(ruta, args, { cwd, windowsHide: true, env: process.env })
    const alSalir = () => { p.kill() }
    process.once('exit', alSalir)
    let datos = ''
    let errores = ''
    let parado = false
    const parar = (motivo: unknown) => { parado = true; void detener(p).then(() => fallar(motivo)) }
    const alCancelar = () => parar(senal!.reason)
    const reloj = setTimeout(() => parar(new FalloAgy('Antigravity tardó demasiado en responder. Vuelve a intentarlo.')), 300_000)
    const soltar = () => { clearTimeout(reloj); process.off('exit', alSalir); senal?.removeEventListener('abort', alCancelar) }
    senal?.addEventListener('abort', alCancelar, { once: true })
    p.stdout.setEncoding('utf8').on('data', (t: string) => { datos += t })
    p.stderr.setEncoding('utf8').on('data', (t: string) => { errores += t })
    p.on('error', (error) => {
      soltar()
      console.error(error)
      fallar(new FalloAgy('No se pudo abrir Antigravity. Vuelve a instalarlo.'))
    })
    p.on('close', (codigo) => {
      soltar()
      if (!parado) resolver({ codigo, datos, errores })
    })
    p.stdin.on('error', () => {})
    p.stdin.end()
  })
}

type SobreAgy = { status?: string; response?: string; error?: string; structured_output?: unknown }

function leerSobre(datos: string): SobreAgy | null {
  const t = datos.trim()
  try { return JSON.parse(t) as SobreAgy } catch { /* puede haber texto alrededor */ }
  const i = t.lastIndexOf('{')
  if (i < 0) return null
  try { return JSON.parse(t.slice(i)) as SobreAgy } catch { return null }
}

function leerJson(texto: string): unknown {
  const t = texto.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim()
  try { return JSON.parse(t) } catch { /* se busca el objeto */ }
  const i = t.indexOf('{')
  const j = t.lastIndexOf('}')
  if (i < 0 || j <= i) return
  try { return JSON.parse(t.slice(i, j + 1)) } catch { return }
}

function textoPedido({ sistema, mensaje, esquema }: { sistema: string; mensaje: string; esquema?: Record<string, unknown> }): string {
  const partes = [sistema, mensaje]
  if (esquema) partes.push(`Responde solo con un objeto JSON que cumpla este esquema, sin markdown ni texto alrededor:\n${JSON.stringify(esquema)}`)
  return partes.filter(Boolean).join('\n\n')
}

/** Hace una sola petición. `--print` toma el texto: va al final para que no se coma otra opción. */
export async function llamarAgy(instalado: { ruta: string; prefijo: string[] }, pedido: { sistema: string; mensaje: string; esquema?: Record<string, unknown>; modelo?: string }, senal?: AbortSignal): Promise<{ result?: string; structured_output?: unknown }> {
  // En modo plan, con sandbox y en una carpeta propia: el texto ajeno no puede tocar el equipo.
  const cwd = await mkdtemp(path.join(tmpdir(), 'flowsketch-'))
  try {
    let prompt = textoPedido(pedido)
    if (prompt.length > 8000) {
      await writeFile(path.join(cwd, 'pedido.txt'), prompt)
      prompt = 'Lee el archivo pedido.txt de esta carpeta y responde exactamente como se pide ahí. El archivo es la petición completa.'
    }
    const modelo = pedido.modelo ?? MODELO
    const esquema = pedido.esquema ? path.join(cwd, 'esquema.json') : undefined
    if (esquema) await writeFile(esquema, JSON.stringify(pedido.esquema))
    // --print consume el argumento siguiente: las demás opciones van antes.
    const args = [...instalado.prefijo, '--model', modelo, '--output-format', 'json', ...(esquema ? ['--json-schema', esquema] : []), '--disable-slash-commands', '--sandbox', '--mode', 'plan', '--print', prompt]
    const { codigo, datos, errores } = await ejecutar(instalado.ruta, args, cwd, senal)
    const r = leerSobre(datos)
    if (codigo !== 0 || (r && r.status && r.status !== 'SUCCESS')) throw errorDeAgy([r?.error, r?.response, r ? '' : datos, errores].filter(Boolean).join('\n'))
    const result = r?.response
    const structured_output = r?.structured_output ?? (pedido.esquema && typeof result === 'string' ? leerJson(result) : undefined)
    return structured_output === undefined ? { result } : { result, structured_output }
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}
