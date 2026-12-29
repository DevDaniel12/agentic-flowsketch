// Ejecuta flujos desde el servidor del editor, con el modelo y Google simulados.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { pathToFileURL } from 'node:url'
import { crearProyecto, funcionDe, RAIZ } from '../server/codigo.ts'
import type { Suceso } from '../server/ejecutar.ts'
import { crearServidor } from '../server/index.ts'
import type { Flujo } from '../shared/flujo.ts'
import { leerCsv, leerMarkdown, PEDIDOS, sinValla } from '../shared/salida.ts'
import { textoDeOffice } from '../template/src/lib/office.ts'
import { crearExcel, crearWord } from '../template/src/lib/salida.ts'
import { avanzar, type Marcha } from '../web/ejecucion.ts'
import { abrir as abrirEditor, heredarModelo, modeloComun, nodoNuevo, ponerCampo, usarEnTodos, usarProveedor } from '../web/estado.ts'
import { EJEMPLOS } from './con-clave.ts'
import * as originales from '../shared/ejemplos.ts'

const ejemplo = (titulo: string) => EJEMPLOS.find((e) => e.titulo === titulo)!.crear()
const documentos = () => ejemplo('Pregunta a tus documentos')
const dice = (text: string) => [{ type: 'text', text }]

async function abrir(t: TestContext, { guion = [] as unknown[], extra = {} as Record<string, string> } = {}) {
  // Dentro de FlowSketch: el proyecto usa sus dependencias sin instalar nada.
  await mkdir(path.join(RAIZ, '.cache'), { recursive: true })
  const datos = await mkdtemp(path.join(RAIZ, '.cache', 'ejecutar-'))
  t.after(() => rm(datos, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }))
  const registro = path.join(datos, 'registro.jsonl')
  await writeFile(registro, '')
  const { ANTHROPIC_API_KEY: _a, ANTHROPIC_AUTH_TOKEN: _b, LANGSMITH_API_KEY: _c, GOOGLE_CLIENT_ID: _d, GOOGLE_CLIENT_SECRET: _e, ...limpio } = process.env
  const entorno = { ...limpio, REGISTRO: registro, GUION: JSON.stringify(guion), ANTHROPIC_API_KEY: 'x', ...extra }
  const s = crearServidor({ datos, programa: { args: ['--import', pathToFileURL(path.join(RAIZ, 'tests/simulador.mjs')).href], entorno } })
  await new Promise<void>((listo) => s.listen(0, '127.0.0.1', listo))
  t.after(() => { s.closeAllConnections(); s.close() })
  const origen = `http://127.0.0.1:${(s.address() as AddressInfo).port}`
  const pedir = (ruta: string, cuerpo?: unknown, signal?: AbortSignal) => fetch(origen + ruta, { signal, ...(cuerpo ? { method: 'POST', headers: { 'content-type': 'application/json', origin: origen }, body: JSON.stringify(cuerpo) } : {}) })
  const json = async (ruta: string, cuerpo: unknown) => { const r = await pedir(ruta, cuerpo); return { estado: r.status, dato: await r.json() as any } }
  /** `decidir` da lo que se responde a cada aprobación. */
  const correr = async (flujo: Flujo, decidir: unknown = true, corte?: { cuando: (s: Suceso) => boolean; senal: AbortController }) => {
    const r = await pedir('/api/ejecutar', { flujo, entrada: 'horario' }, corte?.senal.signal)
    assert.equal(r.status, 200, await (r.status === 200 ? '' : r.text()))
    const sucesos: Suceso[] = []
    let ejecucion = ''
    let resto = ''
    for await (const trozo of r.body!.pipeThrough(new TextDecoderStream())) {
      const lineas = (resto + trozo).split('\n')
      resto = lineas.pop()!
      for (const l of lineas) {
        const s = JSON.parse(l) as Suceso
        sucesos.push(s)
        if (s.tipo === 'abierta') ejecucion = s.ejecucion
        if (s.tipo === 'aprobar') assert.equal((await pedir('/api/responder', { ejecucion, id: s.id, aprobado: decidir })).status, 200)
        if (corte?.cuando(s)) corte.senal.abort()
      }
    }
    return sucesos
  }
  return { datos, pedir, json, correr, registro }
}
const fin = (s: Suceso[]) => { const u = s.at(-1)!; assert.equal(u.tipo, 'fin', JSON.stringify(u)); return (u as Extract<Suceso, { tipo: 'fin' }>).entregas }
const anadir = (flujo: Flujo, nombre = 'horario.md', texto = 'Horario: abre a las nueve.') => ({ flujo, carpeta: 'documentos', nombre, datos: Buffer.from(texto).toString('base64') })

test('un flujo se ejecuta sin instalar nada y cuenta por dónde va', { timeout: 120_000 }, async (t) => {
  const { json, correr, pedir, datos } = await abrir(t, { guion: [dice('# Respuesta\n\nAbre a las **nueve**.')] })
  const f = ponerCampo(documentos(), 'fin', 'formato', 'documento')
  assert.equal((await json('/api/codigo', { flujo: f })).estado, 200)
  assert.deepEqual((await json('/api/documentos', { flujo: f })).dato, [{ carpeta: 'documentos', archivos: [] }])
  assert.deepEqual((await json('/api/documentos', anadir(f))).dato, [{ carpeta: 'documentos', archivos: ['horario.md'] }])
  const s = await correr(f)
  assert.deepEqual(s.flatMap((x) => (x.tipo === 'nodo' && x.estado === 'termina' ? [`${x.id}>${x.hacia ?? ''}`] : [])), ['inicio>buscar', 'buscar>hay', 'hay>responder', 'responder>revisar', 'revisar>fin', 'fin>'])
  assert.deepEqual(s.flatMap((x) => (x.tipo === 'nodo' && x.id === 'revisar' ? [x.estado] : [])), ['empieza', 'espera', 'empieza', 'termina'])
  const [e] = fin(s)
  assert.equal(e!.formato, 'documento')
  assert.match(e!.archivo!, /^r-pregunta-a-tus-documentos-\d{8}-\d{6}\.docx$/)
  const d = await pedir(`/api/resultados/pregunta-a-tus-documentos/${e!.archivo}`)
  assert.match(d.headers.get('content-disposition')!, /^attachment/)
  assert.match(textoDeOffice(Buffer.from(await d.arrayBuffer())), /Respuesta[^]*Abre a las nueve/)
  assert.ok(!existsSync(path.join(datos, 'proyectos', 'pregunta-a-tus-documentos', 'node_modules')))
})

for (const decision of [false, 'true', 1, null]) {
  test(`solo un «true» aprueba: ${JSON.stringify(decision)} es un no`, { timeout: 120_000 }, async (t) => {
    const { json, correr } = await abrir(t, { guion: [dice('Abre a las nueve.')] })
    const f = documentos()
    await json('/api/codigo', { flujo: f })
    await json('/api/documentos', anadir(f))
    assert.equal(fin(await correr(f, decision))[0]!.texto, 'Descartaste la respuesta.')
  })
}

test('si se detiene, al continuar no repite los pasos ya hechos', { timeout: 120_000 }, async (t) => {
  const { json, correr, pedir } = await abrir(t, { guion: [dice('Ideas.'), dice('Borrador.'), dice('Texto final.')], extra: { PAUSA: '1' } })
  const f = ejemplo('Analizar, redactar y revisar un texto')
  await json('/api/codigo', { flujo: f })
  const senal = new AbortController()
  await assert.rejects(correr(f, true, { senal, cuando: (s) => s.tipo === 'nodo' && s.id === 'redactar' && s.estado === 'empieza' }), /abort/i)
  await new Promise((r) => setTimeout(r, 1500))
  const avance = await json('/api/avance', { flujo: f })
  assert.equal(avance.dato.hay, true, JSON.stringify(avance.dato))
  assert.ok(avance.dato.hechos.includes('analizar'), JSON.stringify(avance.dato))
  assert.equal(avance.dato.ultimo?.id, 'analizar', JSON.stringify(avance.dato))
  assert.equal(avance.dato.parado?.id, 'redactar', JSON.stringify(avance.dato))
  const r = await pedir('/api/ejecutar', { flujo: f, continuar: true })
  assert.equal(r.status, 200, await (r.status === 200 ? '' : r.text()))
  const sucesos: Suceso[] = []
  let resto = ''
  for await (const trozo of r.body!.pipeThrough(new TextDecoderStream())) {
    const lineas = (resto + trozo).split('\n')
    resto = lineas.pop()!
    for (const l of lineas) if (l) sucesos.push(JSON.parse(l) as Suceso)
  }
  assert.deepEqual(sucesos.flatMap((s) => (s.tipo === 'nodo' && s.estado === 'empieza' ? [s.id] : [])), ['redactar', 'revisar', 'fin'])
  assert.equal(fin(sucesos)[0]!.texto, 'Borrador.')
  assert.equal((await json('/api/avance', { flujo: f })).dato.hay, false)
})

test('al detener, el programa termina', { timeout: 120_000 }, async (t) => {
  const { json, correr, registro } = await abrir(t, { extra: { COLGADO: '1' } })
  const f = ejemplo('Analizar, redactar y revisar un texto')
  await json('/api/codigo', { flujo: f })
  const senal = new AbortController()
  await assert.rejects(correr(f, true, { senal, cuando: (s) => s.tipo === 'nodo' && s.id === 'analizar' }), /abort/i)
  await new Promise((r) => setTimeout(r, 1500))
  const antes = await readFile(registro, 'utf8')
  assert.equal((await json('/api/responder', { ejecucion: 'otra', id: 'x', aprobado: true })).estado, 400)
  assert.equal(await readFile(registro, 'utf8'), antes)
})

test('sin clave no empieza, y dice cómo usar la suscripción', { timeout: 60_000 }, async (t) => {
  const { json } = await abrir(t, { extra: { ANTHROPIC_API_KEY: '' } })
  const f = documentos()
  assert.match((await json('/api/ejecutar', { flujo: f, entrada: 'x' })).dato.error, /todavía no tiene código/)
  await json('/api/codigo', { flujo: f })
  const r = await json('/api/ejecutar', { flujo: f, entrada: 'x' })
  assert.equal(r.estado, 400)
  assert.match(r.dato.error, /«Responder» necesita una clave.*suscripción/)
  const g = ejemplo('Responder un correo')
  await json('/api/codigo', { flujo: g })
  assert.match((await json('/api/ejecutar', { flujo: g, entrada: 'x' })).dato.error, /clave de pago|Google Cloud/)
})

test('los documentos solo entran en su carpeta y no reemplazan otros', { timeout: 60_000 }, async (t) => {
  const { json, datos, pedir } = await abrir(t)
  const f = documentos()
  await json('/api/codigo', { flujo: f })
  for (const nombre of ['../fuera.md', '..\\fuera.md', 'C:fuera.md', '.oculto.md', 'nul.txt', 'virus.exe', 'a\u0000.md', '']) assert.equal((await json('/api/documentos', anadir(f, nombre))).estado, 400, nombre)
  for (const carpeta of ['src', '..', 'documentos/..', 3]) assert.equal((await json('/api/documentos', { ...anadir(f), carpeta })).estado, 400, String(carpeta))
  const lejos = ponerCampo(f, 'buscar', 'origen', '../../otra')
  assert.equal((await json('/api/documentos', { ...anadir(lejos), carpeta: '../../otra' })).estado, 400)
  assert.equal((await json('/api/documentos', anadir(f))).estado, 200)
  assert.match((await json('/api/documentos', anadir(f, 'horario.md', 'otro'))).dato.error, /Ya hay un documento/)
  assert.match(await readFile(path.join(datos, 'proyectos/pregunta-a-tus-documentos/documentos/horario.md'), 'utf8'), /nueve/)
  assert.deepEqual(await readdir(datos).then((x) => x.sort()), ['proyectos', 'registro.jsonl'])
  // Solo se descargan resultados.
  for (const r of ['..%2f.env', 'package.json', 'r-..%2fpackage.json', 'r-nada.txt']) assert.equal((await pedir(`/api/resultados/pregunta-a-tus-documentos/${r}`)).status, 404, r)
})

test('el nodo que escribe el resultado sabe qué forma debe tener', () => {
  const codigo = (f: Flujo, id: string) => funcionDe(f.nodos.find((n) => n.id === id)!, f)
  const f = ponerCampo(documentos(), 'fin', 'formato', 'tabla')
  assert.ok(codigo(f, 'responder').includes(JSON.stringify(PEDIDOS.tabla).slice(1, -1)))
  const g = ponerCampo(ejemplo('Analizar, redactar y revisar un texto'), 'fin', 'formato', 'json')
  assert.ok(codigo(g, 'revisar').includes('JSON válido'))
  assert.ok(!codigo(g, 'redactar').includes('JSON válido'), 'solo el último')
  assert.ok(!codigo(documentos(), 'responder').includes('Formato:'))
})

test('Word, Excel, CSV y Markdown', async () => {
  const word = crearWord('# Título & <b>\n\nUn **dato** y [web](https://a.co)\n\n- uno\n  - dos\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\nx < y\n```\u0001')
  assert.match(textoDeOffice(word), /Título & <b>[^]*Un dato y web \(https:\/\/a\.co\)[^]*uno[^]*x < y/)
  const hoja = crearExcel([['Código', 'Total'], ['007', '1234.5'], ['=1+1', '-3']]).toString('latin1')
  assert.match(hoja, />007<\/t>/)
  assert.match(hoja, /<v>1234\.5<\/v>/)
  assert.match(hoja, />=1\+1<\/t>/, 'una fórmula ajena queda como texto')
  assert.deepEqual(leerCsv('a,b\n"x, ""y""\nz", 2\n\n'), [['a', 'b'], ['x, "y"\nz', '2']])
  assert.deepEqual(sinValla('Aquí va:\n```Python\nprint(1)\n```\nListo'), { texto: 'print(1)', lenguaje: 'python' })
  assert.deepEqual(leerMarkdown('[malo](javascript:alert(1))')[0], { tipo: 'parrafo', trozos: [{ texto: '[malo](javascript:alert(1))' }] })
  const inicio = Date.now()
  for (const t of ['**a', '[', '`', '*a ', '| - ', '- ', '```\n']) leerMarkdown(t.repeat(60_000))
  assert.ok(Date.now() - inicio < 4000, `un texto hostil no congela la app: ${Date.now() - inicio} ms`)
})

test('las líneas y los nodos siguen el recorrido, también con varias tareas a la vez', () => {
  let m: Marcha = { nodos: {}, lineas: {}, activos: {} }
  const paso = (id: string, estado: 'empieza' | 'termina' | 'espera', mas = {}) => { m = avanzar(m, { tipo: 'nodo', id, estado, ...mas } as never) }
  paso('jefe', 'empieza')
  paso('jefe', 'termina', { salida: 'salida', hacia: ['obrero'] })
  assert.equal(m.lineas['jefe-salida-obrero'], 'pasa')
  paso('obrero', 'empieza')
  paso('obrero', 'empieza')
  paso('obrero', 'termina', { salida: 'salida', hacia: ['unir'] })
  assert.deepEqual([m.nodos.obrero, m.lineas['jefe-salida-obrero']], ['trabaja', 'pasa'], 'queda otra tarea')
  paso('obrero', 'termina', { salida: 'salida', hacia: ['unir'] })
  assert.deepEqual([m.nodos.obrero, m.lineas['jefe-salida-obrero'], m.lineas['obrero-salida-unir']], ['hecho', 'hecha', 'pasa'])
})

test('el modelo se elige para todos o para uno', () => {
  const f = usarEnTodos(usarProveedor(originales.EJEMPLOS.find((e) => e.titulo.startsWith('Ver una idea'))!.crear(), 'claude-code'), 'modeloClaude', 'haiku')
  assert.equal(modeloComun(f).modeloClaude, 'haiku')
  assert.equal(nodoNuevo(f, 'modelo', { x: 0, y: 900 }).config.modeloClaude, 'haiku', 'los nodos nuevos usan el de todos')
  const g = ponerCampo(f, 'riesgos', 'modeloClaude', 'opus')
  assert.equal(modeloComun(g).modeloClaude, undefined)
  const codigo = crearProyecto(g)['src/grafo.ts']!
  assert.match(codigo, /new ChatClaudeCode\("opus"\)/)
  assert.match(codigo, /new ChatClaudeCode\("haiku"\)/)
  assert.match(crearProyecto(usarProveedor(originales.EJEMPLOS[0]!.crear(), 'claude-code'))['src/grafo.ts']!, /new ChatClaudeCode\(\)/)
  assert.match(crearProyecto(originales.EJEMPLOS[0]!.crear())['src/grafo.ts']!, /new ChatCursor\("grok-4\.7-high"\)/)
  const nuevo = nodoNuevo(abrirEditor(originales.EJEMPLOS[0]!.crear(), false).flujo, 'modelo', { x: 0, y: 900 })
  assert.equal(heredarModelo(f, { ...f, nodos: [...f.nodos, nuevo] }).nodos.at(-1)!.config.modeloClaude, 'haiku')
})
