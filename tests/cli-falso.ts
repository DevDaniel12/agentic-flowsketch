// Un CLI falso: un programa de verdad que anota lo que recibe y contesta lo que se le manda.
import { execFileSync } from 'node:child_process'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'

const WINDOWS = process.platform === 'win32'

const FALSO = `
import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
let orden = JSON.parse(process.env.FALSO_ORDEN)
const diario = path.join(process.env.FALSO_NOTAS, 'diario.jsonl')
if (orden.serie) orden = orden.serie[existsSync(diario) ? readFileSync(diario, 'utf8').trim().split('\\n').length : 0] ?? { errores: 'serie agotada', codigo: 1 }
let entrada = ''
for await (const t of process.stdin.setEncoding('utf8')) entrada += t
const args = process.argv.slice(2)
const print = args.indexOf('--print')
const prompt = print >= 0 ? (args[print + 1] ?? '') : (args.at(-1) ?? '')
const pedido = existsSync('pedido.txt') ? readFileSync('pedido.txt', 'utf8') : null
writeFileSync(path.join(process.env.FALSO_NOTAS, 'visto.json'), JSON.stringify({ args, entrada, cwd: process.cwd(), prompt, pedido }))
appendFileSync(diario, JSON.stringify({ args, entrada, prompt, pedido, clave: process.env.CURSOR_API_KEY ?? null, inicio: Date.now() }) + '\\n')
if (orden.espera) await new Promise((r) => setTimeout(r, orden.espera))
if (orden.colgar) {
  const hijo = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  writeFileSync(path.join(process.env.FALSO_NOTAS, 'pids.json'), JSON.stringify([process.pid, hijo.pid]))
  setInterval(() => {}, 1000)
} else {
  process.stderr.write(orden.errores ?? '')
  process.stdout.write(orden.texto ?? JSON.stringify(orden.dato))
  process.exitCode = orden.codigo ?? 0
}
`
const ENVOLTORIO = `
using System; using System.Diagnostics;
class P { static int Main() {
  string l = Environment.CommandLine; int i = l[0] == '"' ? l.IndexOf('"', 1) + 1 : l.IndexOf(' ');
  var p = Process.Start(new ProcessStartInfo(Environment.GetEnvironmentVariable("FALSO_NODE"), '"' + Environment.GetEnvironmentVariable("FALSO_GUION") + '"' + (i < 0 ? "" : l.Substring(i))) { UseShellExecute = false });
  p.WaitForExit(); return p.ExitCode;
} }`

export async function preparar(t: TestContext) {
  const base = await mkdtemp(path.join(tmpdir(), 'flowsketch con espacios '))
  t.after(() => rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
  const guion = path.join(base, 'falso.mjs')
  let programa = path.join(base, 'programa')
  await writeFile(guion, FALSO)
  if (WINDOWS) {
    programa += '.exe'
    await writeFile(path.join(base, 'p.cs'), ENVOLTORIO)
    execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', `/out:${programa}`, path.join(base, 'p.cs')], { windowsHide: true })
  } else {
    await writeFile(programa, `#!/bin/sh\nexec "$FALSO_NODE" "$FALSO_GUION" "$@"\n`)
  }
  const antes = { ...process.env }
  t.after(() => { for (const k of ['FALSO_NODE', 'FALSO_GUION', 'FALSO_NOTAS', 'FALSO_ORDEN']) if (antes[k] === undefined) delete process.env[k] })
  Object.assign(process.env, { FALSO_NODE: process.execPath, FALSO_GUION: guion, FALSO_NOTAS: base })
  const instalar = async (...ruta: string[]) => {
    const destino = path.join(base, ...ruta)
    await mkdir(path.dirname(destino), { recursive: true })
    await copyFile(programa, destino)
    await chmod(destino, 0o755)
    return destino
  }
  const mandar = (orden: Record<string, unknown>) => { process.env.FALSO_ORDEN = JSON.stringify(orden) }
  const visto = async () => JSON.parse(await readFile(path.join(base, 'visto.json'), 'utf8')) as { args: string[]; entrada: string; cwd: string; prompt: string; pedido: string | null }
  const diario = async () => (await readFile(path.join(base, 'diario.jsonl'), 'utf8')).trim().split('\n').map((l) => JSON.parse(l) as { args: string[]; prompt: string; pedido: string | null; clave: string | null })
  return { base, instalar, mandar, visto, diario, programa }
}
export const vivo = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
export const EXE = (nombre: string) => process.platform === 'win32' ? `${nombre}.exe` : nombre
