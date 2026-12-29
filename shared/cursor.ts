// Usa el Cursor Agent instalado en el equipo, con la sesión de quien lo usa. Lo comparten FlowSketch y los proyectos creados.
import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, closeSync, constants, existsSync, openSync, readdirSync, readSync, statSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** Un fallo de Cursor Agent, explicado para quien lo usa. */
export class FalloCursor extends Error {}

const WINDOWS = process.platform === 'win32'
const MODELO = 'grok-4.7-high'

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

function esArchivo(ruta: string): boolean {
  try { return statSync(ruta).isFile() } catch { return false }
}

/** node.exe + index.js de una carpeta del agente, o de su versión más reciente. */
function deNode(carpeta: string): { ruta: string; prefijo: string[] } | undefined {
  const directo = path.join(carpeta, 'node.exe')
  const indice = path.join(carpeta, 'index.js')
  if (esPrograma(directo) && esArchivo(indice)) return { ruta: directo, prefijo: [indice] }
  const versiones = path.join(carpeta, 'versions')
  if (!existsSync(versiones)) return
  const dirs = readdirSync(versiones).filter((n) => /^\d{4}\.\d{1,2}\.\d{1,2}(-\d{2}-\d{2}-\d{2})?-[a-f0-9]+$/.test(n))
  const clave = (n: string) => {
    const [f, ...r] = n.split('-')
    const [a, m, d] = f!.split('.')
    return `${a}${m!.padStart(2, '0')}${d!.padStart(2, '0')}-${r.join('-')}`
  }
  dirs.sort((a, b) => clave(b).localeCompare(clave(a)))
  for (const n of dirs) {
    const hallado = deNode(path.join(versiones, n))
    if (hallado) return hallado
  }
}

/** En una carpeta: el .exe, o node.exe + index.js si hay un .cmd de pista. Nunca se ejecuta el .cmd. */
function enCarpeta(carpeta: string, pista: boolean): { ruta: string; prefijo: string[] } | undefined {
  if (!WINDOWS) {
    const bin = path.join(carpeta, 'cursor-agent')
    return esPrograma(bin) ? { ruta: bin, prefijo: [] } : undefined
  }
  const exe = path.join(carpeta, 'cursor-agent.exe')
  if (esPrograma(exe)) return { ruta: exe, prefijo: [] }
  if (pista && !existsSync(path.join(carpeta, 'cursor-agent.cmd'))) return
  return deNode(carpeta)
}

function carpetasDe(entorno: NodeJS.ProcessEnv, casa: string): string[] {
  const lista = (WINDOWS ? entorno.PATH ?? entorno.Path : entorno.PATH) ?? ''
  const dirs = [...lista.split(path.delimiter).map((d) => d.trim().replace(/^"(.*)"$/, '$1')), path.join(casa, '.local', 'bin')]
  if (entorno.LOCALAPPDATA) dirs.push(path.join(entorno.LOCALAPPDATA, 'cursor-agent'))
  if (entorno.APPDATA) {
    const raiz = path.join(entorno.APPDATA, 'orca', 'agent-runtimes', 'cursor')
    try {
      for (const n of readdirSync(raiz).sort().reverse()) dirs.push(path.join(raiz, n, 'dist-package'))
    } catch { /* no hay runtime de Orca */ }
  }
  // Una ruta relativa dependería de la carpeta desde la que se abrió FlowSketch.
  return dirs.filter((d) => path.isAbsolute(d))
}

/** Busca Cursor Agent. Un `cursor-agent.cmd` solo sirve de pista: ejecutarlo exigiría una shell. */
export function cursorInstalado(entorno: NodeJS.ProcessEnv, casa: string): { ruta: string; prefijo: string[] } | undefined {
  const pathDirs = new Set(((WINDOWS ? entorno.PATH ?? entorno.Path : entorno.PATH) ?? '').split(path.delimiter).map((d) => d.trim().replace(/^"(.*)"$/, '$1')))
  pathDirs.add(path.join(casa, '.local', 'bin'))
  for (const d of carpetasDe(entorno, casa)) {
    const hallado = enCarpeta(d, pathDirs.has(d) || d === path.join(casa, '.local', 'bin'))
    if (hallado) return hallado
  }
}

export const SATURADA = 'El servicio de IA está saturado o tiene un fallo. Prueba en unos minutos.'
export const RECHAZADA = 'La IA rechazó esta petición. Prueba a escribirla de otra forma.'
export const CORTADA = 'La respuesta de la IA se cortó porque era demasiado larga. Pide un cambio más pequeño.'

/** Traduce un fallo de Cursor Agent. El texto original puede llevar rutas o datos de la cuenta: solo va a la terminal. */
function errorDeCursor(texto: string, estado?: number | null): FalloCursor {
  const casos: [boolean, string][] = [
    [/unknown option|unrecognized/i.test(texto), 'Tu versión de Cursor Agent es antigua. Actualízala e inténtalo de nuevo.'],
    [/cannot use this model|not recognized as a known model|issue with the selected model/i.test(texto), 'Tu cuenta de Cursor no puede usar el modelo elegido. Elige otro modelo.'],
    [/output token maximum|max_tokens/i.test(texto), CORTADA],
    [/usage policy|content.?policy/i.test(texto), RECHAZADA],
    [estado === 402 || /credit|billing|payment/i.test(texto), 'Tu cuenta de Cursor no tiene saldo.'],
    [estado === 401 || estado === 403 || /log ?in\b|not logged|api key|oauth|authenticat|unauthorized|sign in/i.test(texto), 'Cursor Agent no tiene una sesión válida. Ejecuta «agent login» en una terminal e inicia sesión.'],
    [estado === 429 || /\blimit(ing)?\b|\b429\b|quota|rate.?limit/i.test(texto), 'Llegaste al límite de uso de Cursor. Prueba más tarde.'],
    [(estado ?? 0) >= 500 || /overloaded|high load|server error/i.test(texto), SATURADA],
    [/connect|network|route|socket|proxy|certificate|timed out|timeout|stalled|stream|ENOTFOUND/i.test(texto), 'Cursor Agent no pudo conectarse. Revisa tu conexión a internet.'],
  ]
  const caso = casos.find(([es]) => es)
  if (!caso) console.error(`Cursor Agent falló: ${texto.slice(0, 2000)}`)
  return new FalloCursor(caso?.[1] ?? 'Cursor Agent no pudo responder. El detalle está en la terminal.')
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

/** Con una clave en el entorno, Cursor Agent la usaría en lugar de la sesión. */
function sinClaves(): NodeJS.ProcessEnv {
  const { CURSOR_API_KEY: _clave, GROK_BUILD_API_KEY: _llave, CURSOR_API_KEY_FILE: _archivo, ...resto } = process.env
  return resto
}

function ejecutar(ruta: string, args: string[], cwd: string, senal?: AbortSignal): Promise<{ codigo: number | null; datos: string; errores: string }> {
  return new Promise((resolver, fallar) => {
    senal?.throwIfAborted()
    const p = spawn(ruta, args, { cwd, windowsHide: true, env: sinClaves() })
    const alSalir = () => { p.kill() }
    process.once('exit', alSalir)
    let datos = ''
    let errores = ''
    let parado = false
    const parar = (motivo: unknown) => { parado = true; void detener(p).then(() => fallar(motivo)) }
    const alCancelar = () => parar(senal!.reason)
    const reloj = setTimeout(() => parar(new FalloCursor('Cursor Agent tardó demasiado en responder. Vuelve a intentarlo.')), 300_000)
    const soltar = () => { clearTimeout(reloj); process.off('exit', alSalir); senal?.removeEventListener('abort', alCancelar) }
    senal?.addEventListener('abort', alCancelar, { once: true })
    p.stdout.setEncoding('utf8').on('data', (t: string) => { datos += t })
    p.stderr.setEncoding('utf8').on('data', (t: string) => { errores += t })
    p.on('error', (error) => {
      soltar()
      console.error(error)
      fallar(new FalloCursor('No se pudo abrir Cursor Agent. Vuelve a instalarlo.'))
    })
    p.on('close', (codigo) => {
      soltar()
      if (!parado) resolver({ codigo, datos, errores })
    })
    p.stdin.on('error', () => {})
    p.stdin.end()
  })
}

type SobreCursor = { type?: string; subtype?: string; is_error?: boolean; result?: string; error?: string }

function leerSobre(datos: string): SobreCursor | null {
  const t = datos.trim()
  try { return JSON.parse(t) as SobreCursor } catch { /* puede haber texto alrededor */ }
  const i = t.lastIndexOf('{')
  if (i < 0) return null
  try { return JSON.parse(t.slice(i)) as SobreCursor } catch { return null }
}

/** El objeto JSON de una respuesta, aunque venga dentro de un bloque de código. */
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

/** Hace una sola petición. Con `esquema`, el JSON leído de `result` llega en `structured_output`. */
export async function llamarCursor(instalado: { ruta: string; prefijo: string[] }, pedido: { sistema: string; mensaje: string; esquema?: Record<string, unknown>; modelo?: string }, senal?: AbortSignal): Promise<{ result?: string; structured_output?: unknown }> {
  // En modo ask y en una carpeta propia: el texto de un flujo o de un documento ajeno no puede tocar el equipo.
  const cwd = await mkdtemp(path.join(tmpdir(), 'flowsketch-'))
  try {
    let prompt = textoPedido(pedido)
    // --print no lee stdin. Windows limita el largo de una orden: un texto largo va en un archivo.
    if (prompt.length > 8000) {
      await writeFile(path.join(cwd, 'pedido.txt'), prompt)
      prompt = 'Lee el archivo pedido.txt de esta carpeta y responde exactamente como se pide ahí. El archivo es la petición completa.'
    }
    const modelo = pedido.modelo ?? MODELO
    const args = [...instalado.prefijo, '-p', '--trust', '--mode', 'ask', '--output-format', 'json', '--model', modelo, ...(WINDOWS ? [] : ['--sandbox', 'enabled']), prompt]
    const { codigo, datos, errores } = await ejecutar(instalado.ruta, args, cwd, senal)
    const r = leerSobre(datos)
    if (codigo !== 0 || r?.is_error) throw errorDeCursor([r?.result, r?.error, r ? '' : datos, errores].filter(Boolean).join('\n'))
    const result = r?.result
    if (!pedido.esquema) return { result }
    const structured_output = typeof result === 'string' ? leerJson(result) : undefined
    return structured_output === undefined ? { result } : { result, structured_output }
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}
