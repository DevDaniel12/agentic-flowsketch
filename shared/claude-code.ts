// Usa el Claude Code instalado en el equipo, con la sesión de quien lo usa. Lo comparten FlowSketch y los proyectos creados.
import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, closeSync, constants, existsSync, openSync, readSync, statSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

/** Un fallo de Claude Code, explicado para quien lo usa. */
export class FalloClaude extends Error {}

const WINDOWS = process.platform === 'win32'

/** Dice si es un programa de verdad. El paquete de npm deja un texto en su lugar si no pudo instalarlo. */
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

/** Busca el programa de Claude Code. Un `claude.cmd` de npm solo sirve de pista: ejecutarlo exigiría una shell. */
export function claudeInstalado(entorno: NodeJS.ProcessEnv, casa: string): string | undefined {
  const lista = (WINDOWS ? entorno.PATH ?? entorno.Path : entorno.PATH) ?? ''
  const carpetas = [...lista.split(path.delimiter).map((d) => d.trim().replace(/^"(.*)"$/, '$1')), path.join(casa, '.local', 'bin')]
  // Una ruta relativa dependería de la carpeta desde la que se abrió FlowSketch.
  return carpetas.filter((d) => path.isAbsolute(d)).flatMap((d) => {
    if (!WINDOWS) return [path.join(d, 'claude')]
    const modulos = path.join(d, 'node_modules')
    const paquete = path.join(modulos, '@anthropic-ai', 'claude-code')
    const nativo = path.join('@anthropic-ai', `claude-code-win32-${process.arch}`, 'claude.exe')
    const deNpm = existsSync(path.join(d, 'claude.cmd')) ? [path.join(paquete, 'bin', 'claude.exe'), path.join(paquete, 'node_modules', nativo), path.join(modulos, nativo)] : []
    return [path.join(d, 'claude.exe'), ...deNpm]
  }).find(esPrograma)
}

export const SATURADA = 'El servicio de IA está saturado o tiene un fallo. Prueba en unos minutos.'
export const RECHAZADA = 'La IA rechazó esta petición. Prueba a escribirla de otra forma.'
export const CORTADA = 'La respuesta de la IA se cortó porque era demasiado larga. Pide un cambio más pequeño.'
/** Traduce un fallo de Claude Code. El texto original puede llevar rutas o datos de la cuenta: solo va a la terminal. */
function errorDeClaude(texto: string, estado?: number | null): FalloClaude {
  const casos: [boolean, string][] = [
    [/unknown option/i.test(texto), 'Tu versión de Claude Code es antigua. Actualízala con «claude update».'],
    [/requires usage credits|issue with the selected model/i.test(texto), 'Tu cuenta de Claude no puede usar el modelo elegido, o pide créditos aparte. Elige otro modelo.'],
    [/output token maximum|max_tokens/i.test(texto), CORTADA],
    [/usage policy/i.test(texto), RECHAZADA],
    [estado === 402 || /credit/i.test(texto), 'Tu cuenta de Claude Code no tiene saldo.'],
    [estado === 401 || estado === 403 || /log ?in\b|api key|oauth|authenticat/i.test(texto), 'Claude Code no tiene una sesión válida. Ejecuta «claude» en una terminal e inicia sesión.'],
    [estado === 429 || /\blimit(ing)?\b|\b429\b/i.test(texto), 'Llegaste al límite de uso de Claude Code. Prueba más tarde.'],
    [(estado ?? 0) >= 500 || /overloaded|high load|server error/i.test(texto), SATURADA],
    [/connect|network|route|socket|proxy|certificate|timed out|timeout|stalled|stream|ENOTFOUND/i.test(texto), 'Claude Code no pudo conectarse. Revisa tu conexión a internet.'],
  ]
  const caso = casos.find(([es]) => es)
  if (!caso) console.error(`Claude Code falló: ${texto.slice(0, 2000)}`)
  return new FalloClaude(caso?.[1] ?? 'Claude Code no pudo responder. El detalle está en la terminal.')
}

/** Detiene el programa y los que haya abierto. */
export async function detener(p: ChildProcess): Promise<void> {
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

/** Con una clave en el entorno, Claude Code la usaría en lugar de la suscripción. */
function sinClaves(): NodeJS.ProcessEnv {
  const { ANTHROPIC_API_KEY: _clave, ANTHROPIC_AUTH_TOKEN: _llave, ...resto } = process.env
  return resto
}

function ejecutar(ruta: string, args: string[], entrada: string, cwd: string, senal?: AbortSignal): Promise<{ codigo: number | null; datos: string; errores: string }> {
  return new Promise((resolver, fallar) => {
    senal?.throwIfAborted()
    const p = spawn(ruta, args, { cwd, windowsHide: true, env: sinClaves() })
    // Si este programa termina de golpe, Claude Code no se queda abierto.
    const alSalir = () => { p.kill() }
    process.once('exit', alSalir)
    let datos = ''
    let errores = ''
    let parado = false
    const parar = (motivo: unknown) => { parado = true; void detener(p).then(() => fallar(motivo)) }
    const alCancelar = () => parar(senal!.reason)
    const reloj = setTimeout(() => parar(new FalloClaude('Claude Code tardó demasiado en responder. Vuelve a intentarlo.')), 300_000)
    const soltar = () => { clearTimeout(reloj); process.off('exit', alSalir); senal?.removeEventListener('abort', alCancelar) }
    senal?.addEventListener('abort', alCancelar, { once: true })
    p.stdout.setEncoding('utf8').on('data', (t: string) => { datos += t })
    p.stderr.setEncoding('utf8').on('data', (t: string) => { errores += t })
    p.on('error', (error) => {
      soltar()
      console.error(error)
      fallar(new FalloClaude('No se pudo abrir Claude Code. Vuelve a instalarlo.'))
    })
    p.on('close', (codigo) => {
      soltar()
      // Si se detuvo, responde `parar` cuando ya no queda ningún proceso.
      if (!parado) resolver({ codigo, datos, errores })
    })
    p.stdin.on('error', () => {})
    p.stdin.end(entrada)
  })
}

export type RespuestaClaude = { is_error?: boolean; subtype?: string; stop_reason?: string | null; api_error_status?: number | null; structured_output?: unknown; result?: string; errors?: string[] }

/** Hace una sola petición. Con `esquema`, la respuesta llega en `structured_output`; si falta, la IA no cumplió la forma. */
export async function llamarClaude(ruta: string, { sistema, mensaje, esquema, modelo }: { sistema: string; mensaje: string; esquema?: Record<string, unknown>; modelo?: string }, senal?: AbortSignal): Promise<RespuestaClaude> {
  // Sin herramientas, sin MCP y en una carpeta propia: el texto de un flujo o de un documento ajeno no puede tocar el equipo.
  const cwd = await mkdtemp(path.join(tmpdir(), 'flowsketch-'))
  try {
    // Windows limita el largo de una orden: un texto largo va en un archivo.
    const largo = sistema.length > 8000
    if (largo) await writeFile(path.join(cwd, 'sistema.txt'), sistema)
    const { codigo, datos, errores } = await ejecutar(ruta, ['-p', '--output-format', 'json', ...(modelo ? ['--model', modelo] : []), ...(esquema ? ['--json-schema', JSON.stringify(esquema)] : []), '--tools', '', '--strict-mcp-config', '--setting-sources', '',
      '--no-session-persistence', '--disable-slash-commands', ...(largo ? ['--system-prompt-file', path.join(cwd, 'sistema.txt')] : ['--system-prompt', sistema])], mensaje, cwd, senal)
    let r: RespuestaClaude | null = null
    try { r = JSON.parse(datos) as RespuestaClaude | null } catch { /* un fallo al arrancar solo escribe texto */ }
    if (r?.stop_reason === 'refusal') throw new FalloClaude(RECHAZADA)
    if (r?.stop_reason === 'max_tokens') throw new FalloClaude(CORTADA)
    if (r?.subtype === 'error_max_structured_output_retries') return {}
    if (codigo !== 0 || r?.is_error) throw errorDeClaude([r ? r.result : datos, ...(Array.isArray(r?.errors) ? r.errors : []), errores].filter(Boolean).join('\n'), r?.api_error_status)
    return r ?? {}
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}
