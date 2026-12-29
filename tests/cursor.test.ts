// Cursor Agent como proveedor local: se encuentra el programa de verdad y se lee su JSON.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { mock, test, type TestContext } from 'node:test'
import { createAgent, tool } from 'langchain'
import { HumanMessage, SystemMessage } from '@langchain/core/messages'
import { z } from 'zod'
import { cursorInstalado, FalloCursor, llamarCursor } from '../shared/cursor.ts'
import { ChatCursor } from '../template/src/lib/cursor.ts'
import { EXE, preparar } from './cli-falso.ts'

const WINDOWS = process.platform === 'win32'
const ok = (result: string) => ({ dato: { type: 'result', subtype: 'success', is_error: false, result } })
const usa = (nombre: string, argumentos: unknown) => ok(JSON.stringify({ texto: '', llamadas: [{ nombre, argumentos: typeof argumentos === 'string' ? argumentos : JSON.stringify(argumentos) }] }))
const dice = (texto: string) => ok(JSON.stringify({ texto, llamadas: [] }))

async function conFalso(t: TestContext, instalado = true) {
  const falso = await preparar(t)
  if (instalado) await falso.instalar('bin', EXE('cursor-agent'))
  const antes = { ...process.env }
  const nuevas = {
    PATH: path.join(falso.base, 'bin'), HOME: falso.base, USERPROFILE: falso.base,
    APPDATA: path.join(falso.base, 'appdata'), LOCALAPPDATA: path.join(falso.base, 'local'),
    CURSOR_API_KEY: 'clave-secreta', LANGSMITH_TRACING: 'false',
  }
  Object.assign(process.env, nuevas)
  t.after(() => { for (const k of Object.keys(nuevas)) if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k] })
  return falso
}

test('Cursor: se encuentra en el PATH y responde JSON', { timeout: 60_000 }, async (t) => {
  const { base, mandar, visto } = await conFalso(t)
  mandar(ok('Hola'))
  const hallado = cursorInstalado({ PATH: path.join(base, 'bin') }, path.join(base, 'casa'))
  assert.ok(hallado)
  assert.equal(path.basename(hallado!.ruta), EXE('cursor-agent'))
  assert.deepEqual(hallado!.prefijo, [])
  const r = await new ChatCursor().invoke([new SystemMessage('Sé breve'), new HumanMessage('¿Qué tal?')])
  assert.equal(r.text, 'Hola')
  const v = await visto()
  assert.ok(v.args.includes('-p') && v.args.includes('--trust') && v.args.includes('ask') && v.args.includes('json'))
  assert.equal(v.args[v.args.indexOf('--model') + 1], 'grok-4.7-high')
  assert.match(v.prompt, /Sé breve/)
  assert.match(v.prompt, /¿Qué tal\?/)
  assert.equal(v.entrada, '')
  assert.ok(!existsSync(v.cwd), 'la carpeta temporal se borra')
})

test('Cursor: un .cmd no se ejecuta; con node.exe e index.js sí se encuentra', { timeout: 60_000, skip: !WINDOWS }, async (t) => {
  const falso = await preparar(t)
  const marca = path.join(falso.base, 'ejecutado.txt')
  await mkdir(path.join(falso.base, 'suelto'), { recursive: true })
  await writeFile(path.join(falso.base, 'suelto', 'cursor-agent.cmd'), `@echo x > "${marca}"\r\n`)
  assert.equal(cursorInstalado({ PATH: path.join(falso.base, 'suelto') }, path.join(falso.base, 'casa')), undefined)

  await falso.instalar('pista', 'node.exe')
  await writeFile(path.join(falso.base, 'pista', 'index.js'), '// pista\n')
  await writeFile(path.join(falso.base, 'pista', 'cursor-agent.cmd'), `@echo x > "${marca}"\r\n`)
  const hallado = cursorInstalado({ PATH: path.join(falso.base, 'pista') }, path.join(falso.base, 'casa'))
  assert.ok(hallado)
  assert.equal(path.basename(hallado!.ruta), 'node.exe')
  assert.equal(path.basename(hallado!.prefijo[0]!), 'index.js')
  falso.mandar(ok('desde node'))
  assert.equal((await llamarCursor(hallado!, { sistema: 's', mensaje: 'm' })).result, 'desde node')
  assert.ok(!existsSync(marca))
})

test('Cursor: un .cmd suelto no cuenta como instalación', { timeout: 60_000, skip: !WINDOWS }, async (t) => {
  const { base } = await conFalso(t, false)
  await mkdir(path.join(base, 'bin'), { recursive: true })
  await writeFile(path.join(base, 'bin', 'cursor-agent.cmd'), '@echo no\r\n')
  assert.equal(cursorInstalado(process.env, base), undefined)
  await assert.rejects(new ChatCursor().invoke('hola'), /No se encontró Cursor Agent/)
})

test('Cursor: si no está instalado, se explica', { timeout: 60_000 }, async (t) => {
  await conFalso(t, false)
  assert.equal(cursorInstalado(process.env, process.env.HOME ?? ''), undefined)
  await assert.rejects(new ChatCursor().invoke('hola'), /No se encontró Cursor Agent/)
})

test('Cursor: un texto largo va en pedido.txt y el esquema se lee de result', { timeout: 60_000 }, async (t) => {
  const { mandar, visto } = await conFalso(t)
  const hallado = cursorInstalado(process.env, process.env.HOME ?? '')!
  mandar(ok('```json\n{"ok":true}\n```'))
  const r = await llamarCursor(hallado, { sistema: 's', mensaje: 'm', esquema: { type: 'object' } })
  assert.deepEqual(r.structured_output, { ok: true })
  const largo = 'á'.repeat(9000)
  mandar(ok('listo'))
  await llamarCursor(hallado, { sistema: largo, mensaje: 'corto' })
  const v = await visto()
  assert.equal(v.pedido?.startsWith(largo), true)
  assert.match(v.prompt, /pedido\.txt/)
  assert.ok(v.prompt.length < 200)
})

test('Cursor: las herramientas las ejecuta el proyecto', { timeout: 60_000 }, async (t) => {
  const { mandar } = await conFalso(t)
  mandar({ serie: [usa('leer', { id: '7' }), usa('leer', 'esto no es JSON'), dice('Listo')] })
  const usos: unknown[] = []
  const leer = tool(async (x) => { usos.push(x); return 'ok' }, { name: 'leer', description: 'Lee', schema: z.object({ id: z.string() }) })
  const r = await createAgent({ model: new ChatCursor(), tools: [leer], systemPrompt: 'Ayuda' }).invoke({ messages: [{ role: 'user', content: 'Lee el 7' }] })
  assert.equal(r.messages.at(-1)!.text, 'Listo')
  assert.deepEqual(usos, [{ id: '7' }])
})

test('Cursor: los fallos se explican sin rutas', { timeout: 60_000 }, async (t) => {
  const { mandar } = await conFalso(t)
  const terminal = mock.method(console, 'error', () => {})
  t.after(() => terminal.mock.restore())
  const pedir = () => new ChatCursor().invoke('hola')
  mandar({ dato: { type: 'result', is_error: true, result: 'Not logged in · Please run agent login C:\\Users\\ana secreto' }, codigo: 1 })
  await assert.rejects(pedir(), (e: Error) => {
    assert.ok(e instanceof FalloCursor)
    assert.match(e.message, /sesión/)
    assert.doesNotMatch(e.message, /secreto|Users/)
    return true
  })
  mandar({ dato: { type: 'result', is_error: true, result: 'usage limit reached C:\\Users\\ana secreto' }, codigo: 1 })
  await assert.rejects(pedir(), (e: Error) => {
    assert.match(e.message, /límite de uso/)
    assert.doesNotMatch(e.message, /secreto|Users/)
    return true
  })
})

test('Cursor: APPDATA de Orca encuentra dist-package aunque no esté en el PATH', { timeout: 60_000, skip: !WINDOWS }, async (t) => {
  const falso = await preparar(t)
  const dist = path.join(falso.base, 'appdata', 'orca', 'agent-runtimes', 'cursor', '2026.12.23', 'dist-package')
  await falso.instalar('appdata', 'orca', 'agent-runtimes', 'cursor', '2026.12.23', 'dist-package', 'node.exe')
  await writeFile(path.join(dist, 'index.js'), '// runtime\n')
  const hallado = cursorInstalado({ PATH: path.join(falso.base, 'vacio'), APPDATA: path.join(falso.base, 'appdata') }, path.join(falso.base, 'casa'))
  assert.ok(hallado)
  assert.equal(path.basename(hallado!.ruta), 'node.exe')
})
