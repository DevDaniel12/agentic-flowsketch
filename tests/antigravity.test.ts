// Antigravity como proveedor local: se encuentra agy.exe y se lee su JSON.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { mock, test, type TestContext } from 'node:test'
import { createAgent, tool } from 'langchain'
import { HumanMessage, SystemMessage } from '@langchain/core/messages'
import { z } from 'zod'
import { agyInstalado, FalloAgy, llamarAgy } from '../shared/antigravity.ts'
import { ChatAntigravity } from '../template/src/lib/antigravity.ts'
import { EXE, preparar } from './cli-falso.ts'

const WINDOWS = process.platform === 'win32'
const ok = (response: string, structured_output?: unknown) => ({ dato: { status: 'SUCCESS', response, ...(structured_output === undefined ? {} : { structured_output }) } })
const usa = (nombre: string, argumentos: unknown) => ok('', { texto: '', llamadas: [{ nombre, argumentos: typeof argumentos === 'string' ? argumentos : JSON.stringify(argumentos) }] })
const dice = (texto: string) => ok('', { texto, llamadas: [] })

async function conFalso(t: TestContext, instalado = true) {
  const falso = await preparar(t)
  if (instalado) await falso.instalar('bin', EXE('agy'))
  const antes = { ...process.env }
  const nuevas = {
    PATH: path.join(falso.base, 'bin'), HOME: falso.base, USERPROFILE: falso.base,
    APPDATA: path.join(falso.base, 'appdata'), LOCALAPPDATA: path.join(falso.base, 'local'),
    LANGSMITH_TRACING: 'false',
  }
  Object.assign(process.env, nuevas)
  t.after(() => { for (const k of Object.keys(nuevas)) if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k] })
  return falso
}

test('Antigravity: se encuentra en el PATH y responde JSON', { timeout: 60_000 }, async (t) => {
  const { base, mandar, visto } = await conFalso(t)
  mandar(ok('Hola\n'))
  const hallado = agyInstalado({ PATH: path.join(base, 'bin') }, path.join(base, 'casa'))
  assert.ok(hallado)
  assert.equal(path.basename(hallado!.ruta), EXE('agy'))
  const r = await new ChatAntigravity().invoke([new SystemMessage('Sé breve'), new HumanMessage('¿Qué tal?')])
  assert.equal(r.text, 'Hola\n')
  const v = await visto()
  assert.ok(v.args.includes('--print') && v.args.includes('--sandbox') && v.args.includes('plan') && v.args.includes('json'))
  assert.equal(v.args[v.args.indexOf('--model') + 1], 'gemini-helium-high')
  assert.ok(v.args.indexOf('--model') < v.args.indexOf('--print'), '--print va al final')
  assert.match(v.prompt, /Sé breve/)
  assert.equal(v.entrada, '')
  assert.ok(!existsSync(v.cwd), 'la carpeta temporal se borra')
})

test('Antigravity: un .cmd no se ejecuta ni cuenta como instalación', { timeout: 60_000, skip: !WINDOWS }, async (t) => {
  const { base } = await conFalso(t, false)
  const marca = path.join(base, 'ejecutado.txt')
  await mkdir(path.join(base, 'bin'), { recursive: true })
  await writeFile(path.join(base, 'bin', 'agy.cmd'), `@echo x > "${marca}"\r\n`)
  assert.equal(agyInstalado(process.env, base), undefined)
  await assert.rejects(new ChatAntigravity().invoke('hola'), /No se encontró Antigravity/)
  assert.ok(!existsSync(marca))
})

test('Antigravity: si no está instalado, se explica', { timeout: 60_000 }, async (t) => {
  await conFalso(t, false)
  assert.equal(agyInstalado(process.env, process.env.HOME ?? ''), undefined)
  await assert.rejects(new ChatAntigravity().invoke('hola'), /No se encontró Antigravity/)
})

test('Antigravity: el esquema va en un archivo y structured_output se lee', { timeout: 60_000 }, async (t) => {
  const { mandar, visto } = await conFalso(t)
  const hallado = agyInstalado(process.env, process.env.HOME ?? '')!
  mandar(ok('{"ok":true}', { ok: true }))
  const r = await llamarAgy(hallado, { sistema: 's', mensaje: 'm', esquema: { type: 'object', properties: { ok: { type: 'boolean' } } } })
  assert.deepEqual(r.structured_output, { ok: true })
  const v = await visto()
  const esquema = v.args[v.args.indexOf('--json-schema') + 1]
  assert.ok(esquema && esquema.endsWith('esquema.json'))
})

test('Antigravity: WinGet Links si LOCALAPPDATA está en el entorno', { timeout: 60_000, skip: !WINDOWS }, async (t) => {
  const falso = await preparar(t)
  await falso.instalar('local', 'Microsoft', 'WinGet', 'Links', 'agy.exe')
  const hallado = agyInstalado({ PATH: path.join(falso.base, 'vacio'), LOCALAPPDATA: path.join(falso.base, 'local') }, path.join(falso.base, 'casa'))
  assert.ok(hallado)
  assert.equal(agyInstalado({ PATH: path.join(falso.base, 'vacio') }, path.join(falso.base, 'casa')), undefined)
})

test('Antigravity: las herramientas las ejecuta el proyecto', { timeout: 60_000 }, async (t) => {
  const { mandar } = await conFalso(t)
  mandar({ serie: [usa('leer', { id: '7' }), usa('leer', 'esto no es JSON'), dice('Listo')] })
  const usos: unknown[] = []
  const leer = tool(async (x) => { usos.push(x); return 'ok' }, { name: 'leer', description: 'Lee', schema: z.object({ id: z.string() }) })
  const r = await createAgent({ model: new ChatAntigravity(), tools: [leer], systemPrompt: 'Ayuda' }).invoke({ messages: [{ role: 'user', content: 'Lee el 7' }] })
  assert.equal(r.messages.at(-1)!.text, 'Listo')
  assert.deepEqual(usos, [{ id: '7' }])
})

test('Antigravity: los fallos se explican sin rutas', { timeout: 60_000 }, async (t) => {
  const { mandar } = await conFalso(t)
  const terminal = mock.method(console, 'error', () => {})
  t.after(() => terminal.mock.restore())
  const pedir = () => new ChatAntigravity().invoke('hola')
  mandar({ dato: { status: 'ERROR', error: 'Please login C:\\Users\\ana secreto', response: '' }, codigo: 1 })
  await assert.rejects(pedir(), (e: Error) => {
    assert.ok(e instanceof FalloAgy)
    assert.match(e.message, /sesión/)
    assert.doesNotMatch(e.message, /secreto|Users/)
    return true
  })
  mandar({ dato: { status: 'ERROR', error: 'quota limit reached C:\\Users\\ana secreto', response: '' }, codigo: 1 })
  await assert.rejects(pedir(), (e: Error) => {
    assert.match(e.message, /límite de uso/)
    assert.doesNotMatch(e.message, /secreto|Users/)
    return true
  })
})
