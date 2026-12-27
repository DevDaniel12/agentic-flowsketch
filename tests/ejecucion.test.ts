// Ejecuta de verdad los proyectos creados, con el modelo y Google simulados.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { crearProyecto, RAIZ } from '../server/codigo.ts'
import { EJEMPLOS } from '../shared/ejemplos.ts'
import type { Flujo } from '../shared/flujo.ts'

type Bloque = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown }
type Nota = { url?: string; metodo?: string; cuerpo?: string; modelo?: { messages: unknown[]; system?: unknown } }

async function ejecutar(f: Flujo, guion: Bloque[][], respuestas: string[], extra: Record<string, string | Buffer> = {}) {
  await mkdir(path.join(RAIZ, '.cache'), { recursive: true })
  const dir = await mkdtemp(path.join(RAIZ, '.cache', 'prueba-'))
  try {
    const sesion = JSON.stringify({ access_token: 'prueba', expiry_date: Date.now() + 3_600_000 })
    for (const [r, t] of Object.entries({ ...crearProyecto(f), '.credenciales/google.json': sesion, ...extra })) {
      await mkdir(path.dirname(path.join(dir, r)), { recursive: true })
      await writeFile(path.join(dir, r), t)
    }
    const registro = path.join(dir, 'registro.jsonl')
    await writeFile(registro, '')
    const p = spawn(process.execPath, ['--import', pathToFileURL(path.join(RAIZ, 'tests/simulador.mjs')).href, 'src/index.ts', 'hola'], {
      cwd: dir, env: { ...process.env, REGISTRO: registro, GUION: JSON.stringify(guion), ANTHROPIC_API_KEY: 'x', GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', LANGSMITH_TRACING: 'false' },
    })
    let salida = ''
    let vistas = 0
    const leer = (d: Buffer) => {
      salida += d.toString()
      while ((salida.match(/¿Aprobar\?/g)?.length ?? 0) > vistas) {
        const r = respuestas[vistas++]
        if (r === undefined) p.stdin.end()
        else p.stdin.write(`${r}\n`)
      }
    }
    p.stdout.on('data', leer)
    p.stderr.on('data', leer)
    const codigo = await new Promise((ok) => p.on('close', ok))
    const notas = (await readFile(registro, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as Nota)
    return { salida, codigo, notas, modelo: notas.filter((n) => n.modelo), escrituras: notas.filter((n) => n.metodo && n.metodo !== 'GET') }
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  }
}
const usa = (id: string, name: string, input: unknown): Bloque => ({ type: 'tool_use', id, name, input })
const dice = (text: string): Bloque => ({ type: 'text', text })
const correo = (f = 1) => EJEMPLOS[f]!.crear()

test('proyectos creados en marcha', { concurrency: true }, async (t) => {
  await Promise.all([
    t.test('dos envíos a la vez: sale solo el aprobado, una sola vez', async () => {
      const r = await ejecutar(correo(), [[usa('a', 'gmail_enviar', { para: 'si@x.com', asunto: 'A', texto: 'uno' }), usa('b', 'gmail_enviar', { para: 'no@x.com', asunto: 'B', texto: 'dos' })], [dice('Terminado')]], ['si', 'no'])
      assert.equal(r.codigo, 0, r.salida)
      assert.equal(r.escrituras.length, 1, r.salida)
      const enviado = Buffer.from(JSON.parse(r.escrituras[0]!.cuerpo!).raw, 'base64url').toString()
      assert.match(enviado, /^To: si@x\.com/)
      assert.equal(r.modelo.length, 2)
      assert.match(JSON.stringify(r.modelo[1]), /rechazó esta acción/)
      assert.match(r.salida, /Terminado/)
    }),
    t.test('dos envíos seguidos: aprobar el segundo no repite el primero', async () => {
      const r = await ejecutar(correo(), [[usa('a', 'gmail_enviar', { para: 'a@x.com', asunto: 'A', texto: 'uno' })], [usa('b', 'gmail_enviar', { para: 'b@x.com', asunto: 'B', texto: 'dos', respondeA: 'x1' })], [dice('Listo')]], ['sí', 'si'])
      assert.equal(r.escrituras.length, 2, r.salida)
      assert.equal(r.modelo.length, 3)
      const segundo = Buffer.from(JSON.parse(r.escrituras[1]!.cuerpo!).raw, 'base64url').toString()
      assert.ok(!/^Bcc:/m.test(segundo), segundo)
    }),
    t.test('si la entrada se cierra, no se borra nada', async () => {
      const r = await ejecutar(correo(), [[usa('a', 'gmail_borrar', { id: 'x1' })], [dice('Nada')]], [])
      assert.equal(r.escrituras.length, 0, r.salida)
      assert.equal(r.codigo, 0, r.salida)
    }),
    t.test('con permiso de crear no existe la herramienta de enviar', async () => {
      const f = correo(); f.nodos.find((n) => n.id === 'gmail')!.config.permiso = 'crear'
      const r = await ejecutar(f, [[usa('a', 'gmail_enviar', { para: 'a@x.com', asunto: 'A', texto: 'x' })], [dice('No pude')]], ['si'])
      assert.equal(r.escrituras.length, 0, r.salida)
    }),
    t.test('Drive: modificar y borrar piden aprobación', async () => {
      const f = correo(); Object.assign(f.nodos.find((n) => n.id === 'gmail')!.config, { servicio: 'drive', permiso: 'todo' })
      const r = await ejecutar(f, [[usa('a', 'drive_modificar', { id: 'd1', contenido: 'nuevo' })], [usa('b', 'drive_borrar', { id: 'd1' })], [dice('Listo')]], ['no', 'si'])
      assert.deepEqual(r.escrituras.map((e) => [e.metodo, e.cuerpo]), [['PATCH', '{"trashed":true}']], r.salida)
    }),
    t.test('documentos: busca en Markdown y PDF, responde y espera aprobación', async () => {
      const r = await ejecutar(correo(0), [[dice('El gato duerme.')]], ['si'], { 'documentos/a.md': 'Los saludos: hola a todos.', 'documentos/b.pdf': pdf('hola desde un PDF') })
      assert.match(JSON.stringify(r.modelo[0]), /saludos/, r.salida)
      assert.match(JSON.stringify(r.modelo[0]), /desde un PDF/)
      assert.match(r.salida, /El gato duerme\.\s*$/)
    }),
    t.test('documentos: sin resultados toma el otro camino sin llamar al modelo', async () => {
      const r = await ejecutar(correo(0), [], [], { 'documentos/a.md': 'Nada que ver.' })
      assert.equal(r.modelo.length, 0)
      assert.match(r.salida, /No encontré nada/)
    }),
  ])
})

function pdf(texto: string): Buffer {
  const dibujo = `BT /F1 12 Tf 50 100 Td (${texto}) Tj ET`
  const objetos = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${dibujo.length}>>stream\n${dibujo}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  let s = '%PDF-1.4\n'
  const pos = objetos.map((o, i) => { const p = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return p })
  const x = s.length
  return Buffer.from(`${s}xref\n0 6\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`)
}
