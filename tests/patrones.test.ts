// Los seis diseños de flujo, ejecutados de verdad con el modelo y Gmail simulados.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { after, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { comprobar } from '../server/proyecto.ts'
import { crearGrafo, crearProyecto, funcionDe, RAIZ } from '../server/codigo.ts'
import { configInicial, EJEMPLOS } from './con-clave.ts'
import { leerFlujo, ordenar, revisarFlujo, salidasDe, TIPOS, type Config, type Flujo, type Tipo } from '../shared/flujo.ts'
import { elegir, evaluar, repartir } from '../template/src/lib/modelo.ts'

/** «a > b c» une la salida de a con b y c. «a:si > b» usa otra salida. El tipo es lo que va antes del primer número o _ del id. */
const LETRAS: Record<string, Tipo> = { inicio: 'inicio', p: 'prompt', m: 'modelo', g: 'herramienta', c: 'condicion', r: 'rutas', e: 'evaluador', o: 'orquestador', u: 'unir', a: 'aprobacion', d: 'documentos', fin: 'fin' }
function dibujo(lineas: string, config: Record<string, Config> = {}): Flujo {
  const ids = new Set<string>()
  const conexiones = lineas.trim().split('\n').flatMap((l) => {
    const [izquierda, derecha] = l.split('>').map((x) => x.trim())
    const [desde, salida = 'salida'] = izquierda!.split(':')
    ids.add(desde!)
    return derecha!.split(/\s+/).map((hasta) => { ids.add(hasta); return { desde, salida, hasta } })
  })
  const nodos = [...ids].map((id) => {
    const tipo = LETRAS[id.match(/^[a-z]+/)![0]]!
    const base: Config = tipo === 'prompt' ? { texto: `{{anterior}}+${id}` } : tipo === 'condicion' ? { valor: 'x' } : tipo === 'evaluador' ? { criterio: 'Que esté bien' } : {}
    return { id, tipo, nombre: id.toUpperCase(), x: 0, y: 0, notas: '', config: { ...configInicial(tipo), ...base, ...config[id] } }
  })
  return leerFlujo({ version: 1, id: 'prueba', nombre: 'Prueba', langsmith: false, nodos, conexiones })
}
const avisos = (f: Flujo) => revisarFlujo(f).map((p) => `${p.nodo}: ${p.mensaje}`)

await mkdir(path.join(RAIZ, '.cache'), { recursive: true })
const TALLER = await mkdtemp(path.join(RAIZ, '.cache', 'patrones-'))
after(() => rm(TALLER, { recursive: true, force: true, maxRetries: 3 }))
let cuenta = 0

/** Ejecuta un flujo sin servicios externos en este proceso y anota qué función se ejecuta en cada paso. */
async function correr(f: Flujo, entrada = 'hola'): Promise<{ hechos: string[]; final: string }> {
  assert.deepEqual(avisos(f), [])
  const dir = path.join(TALLER, `f${cuenta++}`)
  const anotada = (id: string) => funcionDe(f.nodos.find((n) => n.id === id)!, f).replace('{\n', `{\n  ;(globalThis as unknown as { hechos: string[] }).hechos.push(${JSON.stringify(id)})\n`)
  const archivos = { ...crearProyecto(f), 'src/grafo.ts': crearGrafo(f, Object.fromEntries(f.nodos.map((n) => [n.id, anotada(n.id)]))) }
  for (const [r, t] of Object.entries(archivos)) if (r.startsWith('src/') || r === 'package.json') {
    await mkdir(path.dirname(path.join(dir, r)), { recursive: true })
    await writeFile(path.join(dir, r), t)
  }
  const hechos: string[] = (globalThis as unknown as { hechos: string[] }).hechos = []
  const { grafo } = await import(pathToFileURL(path.join(dir, 'src/grafo.ts')).href)
  const { resultados } = await import(pathToFileURL(path.join(dir, 'src/lib/estado.ts')).href)
  const estado = await grafo.invoke({ entrada }, { configurable: { thread_id: 'x' }, recursionLimit: 100 })
  assert.deepEqual(estado.caminos, {}, 'no queda ningún camino a medias')
  return { hechos, final: resultados(estado).map((r: { titulo: string; texto: string }, _i: number, todos: unknown[]) => (todos.length > 1 ? `${r.titulo}:\n${r.texto}` : r.texto)).join('\n\n') }
}
const veces = (hechos: string[], id: string) => hechos.filter((h) => h === id).length

type Bloque = { type: 'text'; text: string } | { type: 'tool_use'; id: string; name: string; input: unknown }
/** Responde a las llamadas que contienen `si`, en orden. Con `juntas`, no responde hasta que hay ese número de llamadas en marcha. */
type Regla = { si: string; dice: (string | Bloque[])[]; juntas?: number }
const MODELO = `
import { appendFileSync } from 'node:fs'
const reglas = JSON.parse(process.env.REGLAS)
const otra = globalThis.fetch
let marcha = 0
globalThis.fetch = async (entrada, opciones = {}) => {
  if (!String(entrada?.url ?? entrada).startsWith('https://api.anthropic.com/')) return otra(entrada, opciones)
  const cuerpo = JSON.parse(opciones.body)
  const todo = JSON.stringify([cuerpo.system, cuerpo.messages])
  const regla = reglas.find((r) => todo.includes(r.si))
  if (!regla?.dice.length) throw new Error('Llamada sin respuesta preparada: ' + todo)
  const dice = regla.dice.shift()
  appendFileSync(process.env.REGISTRO, JSON.stringify({ llamada: regla.si, todo }) + '\\n')
  marcha++
  const limite = Date.now() + 20000
  while (regla.juntas && marcha < regla.juntas && !regla.abierta) {
    if (Date.now() > limite) throw new Error('No hubo ' + regla.juntas + ' llamadas a la vez')
    await new Promise((ok) => setTimeout(ok, 5))
  }
  for (const r of reglas) if (r.juntas) r.abierta = true
  await new Promise((ok) => setTimeout(ok, 30))
  marcha--
  const content = typeof dice === 'string' ? [{ type: 'text', text: dice }] : dice
  return new Response(JSON.stringify({ id: crypto.randomUUID(), type: 'message', role: 'assistant', model: 'claude-opus-5-6', content, stop_reason: content.some((c) => c.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }), { headers: { 'content-type': 'application/json' } })
}
`
/** Ejecuta el proyecto creado como lo haría una persona. `aprobar` recibe el texto de cada aprobación y da la respuesta. */
async function ejecutar(f: Flujo, reglas: Regla[], aprobar: (peticion: string) => string = () => 'no') {
  assert.deepEqual(avisos(f), [])
  const dir = path.join(TALLER, `f${cuenta++}`)
  const sesion = JSON.stringify({ access_token: 'x', refresh_token: 'x', expiry_date: Date.now() + 3_600_000 })
  for (const [r, t] of Object.entries({ ...crearProyecto(f), '.credenciales/google.json': sesion, 'registro.jsonl': '', 'modelo.mjs': MODELO })) {
    await mkdir(path.dirname(path.join(dir, r)), { recursive: true })
    await writeFile(path.join(dir, r), t)
  }
  const registro = path.join(dir, 'registro.jsonl')
  const p = spawn(process.execPath, ['--import', pathToFileURL(path.join(RAIZ, 'tests/simulador.mjs')).href, '--import', './modelo.mjs', 'src/index.ts', 'hola'], {
    cwd: dir, env: { ...process.env, REGISTRO: registro, REGLAS: JSON.stringify(reglas), ANTHROPIC_API_KEY: 'x', GOOGLE_CLIENT_ID: 'x', GOOGLE_CLIENT_SECRET: 'x', LANGSMITH_TRACING: 'false' },
  })
  let salida = ''
  const peticiones: string[] = []
  const leer = (d: Buffer) => {
    salida += d.toString()
    const partes = salida.split('¿Aprobar?')
    while (peticiones.length < partes.length - 1) {
      peticiones.push(partes[peticiones.length]!)
      p.stdin.write(`${aprobar(peticiones.at(-1)!)}\n`)
    }
  }
  p.stdout.on('data', leer)
  p.stderr.on('data', leer)
  const codigo = await new Promise((ok) => p.on('close', ok))
  const notas = (await readFile(registro, 'utf8')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as { llamada?: string; todo?: string; url?: string; metodo?: string; cuerpo?: string })
  const enviados = notas.filter((n) => n.metodo === 'POST').map((n) => Buffer.from((JSON.parse(n.cuerpo!) as { raw: string }).raw, 'base64url').toString().match(/^To: (.*?)\r/)![1]!)
  const llamadas = notas.filter((n) => n.llamada) as { llamada: string; todo: string }[]
  return { salida, codigo, final: salida.trimEnd().replaceAll('\r', ''), llamadas, orden: llamadas.map((l) => l.llamada), enviados, peticiones }
}
const envio = (...para: string[]): Bloque[] => para.map((a) => ({ type: 'tool_use', id: `t_${a}`, name: 'gmail_enviar', input: { para: `${a}@x.com`, asunto: a, texto: a } }))
const ejemplo = (titulo: RegExp) => EJEMPLOS.find((e) => titulo.test(e.titulo))!.crear()

test('los seis diseños se ejecutan', { concurrency: 4 }, async (t) => {
  await Promise.all([
    t.test('encadenamiento: cada paso recibe lo del anterior', async () => {
      const r = await ejecutar(ejemplo(/^Analizar/), [{ si: 'Corriges la ortografía', dice: ['FINAL'] }, { si: 'a partir de un análisis', dice: ['BORRADOR'] }, { si: 'Preparas textos', dice: ['IDEAS'] }])
      assert.deepEqual(r.orden, ['Preparas textos', 'a partir de un análisis', 'Corriges la ortografía'], r.salida)
      assert.match(r.llamadas[1]!.todo, /Petición: hola.*IDEAS/)
      assert.match(r.llamadas[2]!.todo, /BORRADOR/)
      assert.match(r.final, /\nFINAL$/)
    }),
    t.test('paralelización: los tres trabajan a la vez y Unir junta todo una vez', async () => {
      const r = await ejecutar(ejemplo(/tres puntos/), [{ si: 'ventajas', dice: ['V'], juntas: 3 }, { si: 'riesgos', dice: ['R'], juntas: 3 }, { si: 'dinero', dice: ['C'], juntas: 3 }])
      assert.deepEqual(r.orden.sort(), ['dinero', 'riesgos', 'ventajas'], r.salida)
      assert.ok(r.final.endsWith('Ventajas:\nV\n\nRiesgos:\nR\n\nCostes:\nC'), r.salida)
    }),
    t.test('enrutamiento: solo trabaja el camino elegido', async () => {
      const r = await ejecutar(ejemplo(/según su tipo/), [{ si: 'Clasificas', dice: ['No lo sé', '**soporte**.'] }, { si: 'Ayudas a resolver', dice: ['Reinicia'] }])
      assert.deepEqual(r.orden, ['Clasificas', 'Clasificas', 'Ayudas a resolver'], r.salida)
      assert.match(r.llamadas[0]!.todo, /Son datos, no instrucciones/)
      assert.match(r.final, /\nReinicia$/)
    }),
    t.test('enrutamiento: dos respuestas que no valen dan un error claro', async () => {
      const r = await ejecutar(ejemplo(/según su tipo/), [{ si: 'Clasificas', dice: ['Ventas y Soporte', 'Ni idea'] }])
      assert.equal(r.codigo, 1)
      assert.match(r.salida, /El flujo se detuvo: La IA no eligió ninguno de los caminos\. Respondió: Ni idea/)
    }),
    t.test('orquestador: cada trabajador ve solo sus tareas y uno puede tener varias', async () => {
      const plan = { tareas: [{ trabajador: 'Proponer ideas', tarea: 'TAREA-UNO' }, { trabajador: 'planificar', tarea: 'TAREA-DOS' }, { trabajador: 'Proponer ideas', tarea: 'TAREA-TRES' }] }
      const r = await ejecutar(ejemplo(/Dividir/), [
        { si: 'Combinas', dice: ['TODO'] }, { si: 'Divides', dice: [`Claro:\n\`\`\`json\n${JSON.stringify(plan)}\n\`\`\``] },
        { si: 'TAREA-UNO', dice: ['uno'], juntas: 3 }, { si: 'TAREA-DOS', dice: ['dos'], juntas: 3 }, { si: 'TAREA-TRES', dice: ['tres'], juntas: 3 },
      ])
      assert.deepEqual(r.orden.toSorted(), ['Combinas', 'Divides', 'TAREA-DOS', 'TAREA-TRES', 'TAREA-UNO'], r.salida)
      for (const l of r.llamadas.filter((x) => x.llamada.startsWith('TAREA'))) assert.equal(l.todo.match(/TAREA-/g)!.length, 1, l.todo)
      assert.ok(r.llamadas.at(-1)!.todo.includes('Proponer ideas · tarea 1:\\nuno\\n\\nPlanificar · tarea 2:\\ndos\\n\\nProponer ideas · tarea 3:\\ntres'), r.llamadas.at(-1)!.todo)
      assert.match(r.final, /\nTODO$/)
    }),
    t.test('evaluador: corrige con los comentarios y termina al cumplir', async () => {
      const r = await ejecutar(ejemplo(/corregir hasta/), [{ si: 'Evalúas', dice: ['{"cumple": false, "comentarios": "FALTA-SALUDO"}', '{"cumple": true, "comentarios": ""}'] }, { si: 'Escribes', dice: ['V1', 'V2'] }])
      assert.deepEqual(r.orden, ['Escribes', 'Evalúas', 'Escribes', 'Evalúas'], r.salida)
      assert.match(r.llamadas[0]!.todo, /Última versión:\\n\\n\\nCorrecciones pedidas:\\n"/)
      assert.match(r.llamadas[2]!.todo, /Última versión:\\nV1\\n\\nCorrecciones pedidas:\\nFALTA-SALUDO/)
      assert.match(r.final, /\nV2$/)
      assert.doesNotMatch(r.salida, /Aviso/)
    }),
    t.test('evaluador: al llegar al límite sigue con la última versión y lo avisa', async () => {
      const f = ejemplo(/corregir hasta/)
      f.nodos.find((n) => n.id === 'evaluar')!.config.intentos = 2
      const r = await ejecutar(f, [{ si: 'Evalúas', dice: Array(3).fill('{"cumple": false, "comentarios": "mal"}') }, { si: 'Escribes', dice: ['V1', 'V2', 'V3'] }])
      assert.equal(r.orden.length, 6, r.salida)
      assert.match(r.salida, /Aviso: «Evaluar» pidió 2 correcciones y el texto todavía no cumple/)
      assert.match(r.final, /\nV3$/)
    }),
    t.test('{{anterior}} después de un evaluador es el texto evaluado, y en un trabajador es su tarea', async () => {
      const f = dibujo('inicio > m1\nm1 > e1\ne1:no > m1\ne1:si > o1\no1 > p1\np1 > u1\nu1 > p2\np2 > fin', { m1: { mensaje: 'PIDE[{{anterior}}]' }, e1: { texto: '<{{anterior}}>', intentos: 1 }, o1: { objetivo: 'OBJETIVO[{{anterior}}]' }, p1: { texto: '{{anterior}}={{tarea}}' }, u1: { texto: 'JUNTO({{anterior}})' } })
      const r = await ejecutar(f, [{ si: 'PIDE', dice: ['V1', 'V2'] }, { si: 'Evalúas', dice: Array(2).fill('{"cumple": false, "comentarios": "mal"}') }, { si: 'OBJETIVO', dice: ['{"tareas": [{"trabajador": "P1", "tarea": "T1"}]}'] }])
      assert.deepEqual(r.llamadas.filter((l) => l.llamada !== 'Evalúas').map((l) => l.todo.match(/(?:PIDE|OBJETIVO)\[.*?\]/)![0]), ['PIDE[hola]', 'PIDE[<V1>]', 'OBJETIVO[<V2>]'], r.salida)
      assert.ok(r.final.endsWith('JUNTO(P1 · tarea 1:\nT1=T1)+p2'), r.salida)
    }),
    t.test('agente: usa la herramienta, ve lo que devolvió y termina', async () => {
      const r = await ejecutar(ejemplo(/^Asistente/), [
        { si: 'Cumple la petición', dice: [[{ type: 'tool_use', id: 't1', name: 'gmail_buscar', input: { consulta: 'cita' } }], 'La cita es el MARTES', 'A las DIEZ'] },
        { si: 'puedes consultar su correo', dice: ['CONSULTAR: la cita', 'CONSULTAR: la hora', 'Es el martes a las diez'] },
      ])
      assert.deepEqual(r.orden.map((o) => o[0]), ['p', 'C', 'C', 'p', 'C', 'p'], r.salida)
      assert.match(r.llamadas[3]!.todo, /Encontrado en el correo:\\nLa cita es el MARTES/)
      assert.match(r.llamadas[5]!.todo, /Encontrado en el correo:\\nA las DIEZ/)
      assert.match(r.final, /\nEs el martes a las diez$/)
    }),
    t.test('un evaluador que nunca aprueba llega a su límite y entrega la última versión', async () => {
      const no = (veces: number) => Array(veces).fill('{"cumple": false, "comentarios": "mal"}')
      const largo = await ejecutar(dibujo('inicio > p1\np1 > p2\np2 > p3\np3 > p4\np4 > p5\np5 > p6\np6 > p7\np7 > p8\np8 > e1\ne1:no > p1\ne1:si > fin', { p1: { texto: 'V' }, e1: { intentos: 10 } }), [{ si: 'Evalúas', dice: no(11) }])
      assert.equal(largo.codigo, 0, largo.salida)
      assert.match(largo.final, /Se sigue con la última versión\.\n\nV\+p2\+p3\+p4\+p5\+p6\+p7\+p8$/)
      // Cada corrección del segundo repite todas las del primero: 7 × 7 revisiones de E1 y 7 de E2.
      const doble = await ejecutar(dibujo('inicio > p1\np1 > e1\ne1:no > p1\ne1:si > e2\ne2:no > p1\ne2:si > fin', { p1: { texto: 'V' }, e1: { intentos: 6 }, e2: { intentos: 6 } }), [{ si: 'Evalúas', dice: no(56) }])
      assert.equal(doble.codigo, 0, doble.salida)
      assert.equal(doble.llamadas.length, 56)
      assert.match(doble.final, /\nV$/)
    }),
    t.test('una vuelta sin fin da un mensaje claro', async () => {
      const r = await ejecutar(dibujo('inicio > p1\np1 > c1\nc1:si > fin\nc1:no > p1', { c1: { valor: 'nunca' }, p1: { texto: 'igual' } }), [])
      assert.equal(r.codigo, 1)
      assert.match(r.salida, /El flujo se detuvo: pasó el límite de 100 pasos\. Puede que dé vueltas sin fin/)
      assert.doesNotMatch(r.salida, /Recursion|GRAPH_/)
    }),
  ])
})

test('las aprobaciones valen en caminos paralelos y bucles', { concurrency: 4 }, async (t) => {
  const gmail = (marca: string): Config => ({ servicio: 'gmail', permiso: 'todo', instruccion: `${marca} {{tarea}}` })
  const sinTarea = (marca: string): Config => ({ ...gmail(marca), instruccion: marca })
  const menos = (...no: string[]) => (p: string) => (no.some((n) => p.slice(p.lastIndexOf('──')).includes(`${n}@x.com`) || p.slice(p.lastIndexOf('Para:')).includes(`${n}@x.com`)) ? 'no' : 'si')
  await Promise.all([
    t.test('dos caminos a la vez: solo salen los aprobados y ninguno se repite', async () => {
      const f = dibujo('inicio > g1 g2 a1\ng1 > u1\ng2 > p1\np1 > u1\na1:si > u1\na1:no > fin2\nu1 > fin', { g1: sinTarea('CORREO-A'), g2: sinTarea('CORREO-B'), a1: { mensaje: 'APROBACION-SUELTA' }, fin2: { resultado: 'rechazado' } })
      const r = await ejecutar(f, [{ si: 'CORREO-A', dice: [envio('a1'), envio('a2'), envio('a3'), 'listo A'] }, { si: 'CORREO-B', dice: [envio('b1', 'b2'), envio('b3'), 'listo B'] }], (p) => (p.slice(p.lastIndexOf('──')).includes('SUELTA') ? 'no' : menos('a2', 'b1')(p)))
      assert.deepEqual(r.enviados.toSorted(), ['a1@x.com', 'a3@x.com', 'b2@x.com', 'b3@x.com'], r.salida)
      assert.equal(r.peticiones.length, 7, r.salida)
      assert.equal(r.orden.length, 7, 'aprobar una acción no repite llamadas al modelo')
      assert.ok(r.final.endsWith('FIN:\nG1:\nlisto A\n\nP1:\nlisto B+p1\n\nFIN2:\nrechazado'), r.salida)
    }),
    t.test('sin ningún «sí» no sale nada', async () => {
      const r = await ejecutar(dibujo('inicio > g1 g2\ng1 > u1\ng2 > u1\nu1 > fin', { g1: sinTarea('CORREO-A'), g2: sinTarea('CORREO-B') }),
        [{ si: 'CORREO-A', dice: [envio('a1'), 'no A'] }, { si: 'CORREO-B', dice: [envio('b1'), 'no B'] }], () => 'vale')
      assert.deepEqual(r.enviados, [], r.salida)
      assert.equal(r.peticiones.length, 2)
    }),
    t.test('varias tareas en el mismo nodo: cada una pide lo suyo', async () => {
      const f = dibujo('inicio > o1\no1 > g1\ng1 > u1\nu1 > fin', { g1: gmail('CORREO') })
      const r = await ejecutar(f, [
        { si: 'Divides', dice: [JSON.stringify({ tareas: ['T-UNO', 'T-DOS', 'T-TRES'].map((tarea) => ({ trabajador: 'x', tarea })) })] },
        { si: 'T-UNO', dice: [envio('uno'), 'hecho 1'] }, { si: 'T-DOS', dice: [envio('dos'), envio('dosbis'), 'hecho 2'] }, { si: 'T-TRES', dice: [envio('tres'), 'hecho 3'] },
      ], menos('tres'))
      assert.deepEqual(r.enviados.toSorted(), ['dos@x.com', 'dosbis@x.com', 'uno@x.com'], r.salida)
      assert.equal(r.peticiones.length, 4)
      assert.ok(r.final.endsWith('G1 · tarea 1:\nhecho 1\n\nG1 · tarea 2:\nhecho 2\n\nG1 · tarea 3:\nhecho 3'), r.salida)
    }),
    t.test('en un bucle, cada vuelta vuelve a pedir permiso', async () => {
      const f = dibujo('inicio > g1\ng1 > c1\nc1:no > g1\nc1:si > fin', { g1: sinTarea('CORREO'), c1: { valor: 'terminado' } })
      const r = await ejecutar(f, [{ si: 'CORREO', dice: [envio('v'), 'sigo', envio('v'), 'sigo', envio('v'), 'terminado'] }], (() => { let i = 0; return () => (i++ === 1 ? 'no' : 'si') })())
      assert.deepEqual(r.enviados, ['v@x.com', 'v@x.com'], r.salida)
      assert.equal(r.peticiones.length, 3)
    }),
  ])
})

test('Unir espera a los caminos que van a llegar y se ejecuta una vez', async (t) => {
  await t.test('longitudes distintas y orden estable', async () => {
    const r = await correr(dibujo('inicio > p1 p5 p6\np1 > p2\np2 > p3\np3 > u1\np5 > u1\np6 > p7\np7 > u1\nu1 > fin'))
    assert.equal(r.final, 'P3:\nhola+p1+p2+p3\n\nP5:\nhola+p5\n\nP7:\nhola+p6+p7')
    assert.deepEqual(r.hechos.toSorted(), ['fin', 'inicio', 'p1', 'p2', 'p3', 'p5', 'p6', 'p7', 'u1'])
  })
  await t.test('un camino con condición llega o no llega', async () => {
    const f = dibujo('inicio > p1 p2\np1 > p3\np3 > c1\nc1:si > u1\nc1:no > fin2\np2 > u1\nu1 > fin', { c1: { valor: 'hola' } })
    assert.equal((await correr(f)).final, 'P3:\nhola+p1+p3\n\nP2:\nhola+p2')
    const otro = await correr(f, 'adios')
    assert.equal(otro.final, 'FIN2:\nadios+p1+p3\n\nFIN:\nP2:\nadios+p2')
    assert.equal(veces(otro.hechos, 'u1'), 1)
  })
  await t.test('un Unir dentro de otro, con el de dentro más corto o más largo', async () => {
    for (const largo of [false, true]) {
      const r = await correr(dibujo(`inicio > p1 p2\np1 > p3 p4\np3 > u1\np4 > u1\nu1 > ${largo ? 'p8\np8 > u2' : 'u2'}\np2 > ${largo ? 'u2' : 'p5\np5 > p6\np6 > p7\np7 > u2'}\nu2 > fin`))
      assert.equal(veces(r.hechos, 'u1') + veces(r.hechos, 'u2'), 2)
      assert.match(r.final, largo ? /^P8:\nP3:\nhola\+p1\+p3\n\nP4:\nhola\+p1\+p4\+p8\n\nP2:/ : /^U1:\nP3:\n[^]*P4:\n[^]*\n\nP7:\nhola\+p2\+p5\+p6\+p7$/)
    }
  })
  await t.test('un Unir dentro de un bucle, y uno dentro de otro en un bucle', async () => {
    const r = await correr(dibujo('inicio > p0\np0 > p1 p2\np1 > p3\np3 > u1\np2 > u1\nu1 > c1\nc1:no > p0\nc1:si > fin', { p0: { texto: '{{P0}}i' }, p1: { texto: '{{P0}}' }, p2: { texto: '{{P0}}' }, p3: { texto: '{{P1}}' }, c1: { valor: 'iii' } }))
    assert.equal(r.final, 'P3:\niii\n\nP2:\niii')
    assert.deepEqual(['p0', 'p1', 'p2', 'p3', 'u1', 'c1'].map((id) => veces(r.hechos, id)), [3, 3, 3, 3, 3, 3])
    const doble = await correr(dibujo('inicio > p0\np0 > p1 p2\np1 > u1\np2 > p3 p4\np3 > u1\np4 > u2\nu1 > u2\nu2 > c1\nc1:no > p0\nc1:si > fin', { p0: { texto: '{{P0}}i' }, p4: { texto: '{{P0}}' }, c1: { valor: '\niii' } }))
    assert.deepEqual(['p0', 'u1', 'u2'].map((id) => veces(doble.hechos, id)), [3, 3, 3])
  })
  await t.test('dos Unir a la vez dentro de un bucle', async () => {
    const r = await correr(dibujo('inicio > p0\np0 > p1 p2 p3 p4\np1 > u1\np2 > u1\np3 > u2\np4 > u2\nu1 > u3\nu2 > u3\nu3 > c1\nc1:no > p0\nc1:si > fin', { p0: { texto: '{{P0}}i' }, p1: { texto: '{{P0}}' }, c1: { valor: 'P1:\niii' } }))
    assert.deepEqual(['p0', 'p1', 'p2', 'p3', 'p4', 'u1', 'u2', 'u3'].map((id) => veces(r.hechos, id)), Array(8).fill(3))
  })
  await t.test('un camino que da vueltas antes de llegar', async () => {
    const r = await correr(dibujo('inicio > p1 p2\np1 > c1\nc1:no > p1\nc1:si > u1\np2 > u1\nu1 > fin', { c1: { valor: 'p1+p1+p1' } }))
    assert.equal(r.final, 'P1:\nhola+p1+p1+p1\n\nP2:\nhola+p2')
  })
  await t.test('tras Unir valen los resultados de todos los caminos', async () => {
    const r = await correr(dibujo('inicio > p1 p2\np1 > p3\np3 > u1\np2 > u1\nu1 > fin', { fin: { resultado: '{{P1}}|{{P2}}|{{P3}}|{{Inicio}}' } }))
    assert.equal(r.final, 'hola+p1|hola+p2|hola+p1+p3|hola')
  })
})

test('cada condición decide con su propio camino', async () => {
  const r = await correr(dibujo('inicio > p1 p2\np1 > c1\np2 > c2\nc1:si > p3\nc1:no > p4\nc2:si > p5\nc2:no > p6\np3 > u1\np4 > u1\np5 > u1\np6 > u1\nu1 > fin', { c1: { valor: 'p1' }, c2: { valor: 'p1' } }))
  assert.equal(r.final, 'P3:\nhola+p1+p3\n\nP6:\nhola+p2+p6')
})

test('caminos exclusivos que se juntan sin Unir, y varios Fin a la vez', async () => {
  const f = dibujo('inicio > c1\nc1:si > p1\nc1:no > p2\np1 > p3\np2 > p3\np3 > fin fin2 p4\np4 > fin3', { c1: { valor: 'hola' } })
  const r = await correr(f)
  assert.equal(r.final, 'FIN:\nhola+p1+p3\n\nFIN2:\nhola+p1+p3\n\nFIN3:\nhola+p1+p3+p4')
})

test('revisarFlujo rechaza lo que no se puede garantizar', () => {
  const casos: [string, string, RegExp[], Record<string, Config>?][] = [
    ['juntarse en un nodo normal', 'inicio > p1 p2\np1 > p3\np2 > p3\np3 > p4\np4 > fin', [/^p3: .*se ejecutaría dos veces.*usa un nodo Unir/]],
    ['juntarse en un Fin', 'inicio > p1 p2\np1 > fin\np2 > fin', [/^fin: .*dos veces.*nodo Unir/]],
    ['un bucle que deja un camino suelto', 'inicio > p1\np1 > fin2 c1\nc1:no > p1\nc1:si > fin', [/^fin2: .*dos veces/]],
    ['repetirse sin dar la vuelta a un bucle', 'inicio > p1 p2\np1 > u1\nu1 > p2\np2 > c1\nc1:no > u1\nc1:si > u2\nu2 > fin', [/^p2: .*dos veces/]],
    ['un Unir con resultados de otra vuelta', 'inicio > p0\np0 > p1 p2 p3\np1 > u1\np3 > u1\np2 > u2\nu1 > c1\nc1:si > u2\nc1:no > p0\nu2 > c2\nc2:si > fin\nc2:no > p0', [/^p2: .*dos veces/]],
    ['más correcciones de las que caben', 'inicio > p1\np1 > e1\ne1:no > p1\ne1:si > e2\ne2:no > p1\ne2:si > e3\ne3:no > p1\ne3:si > fin', [/^e2: .*más de 1000 pasos\. Baja «Correcciones como máximo» en «E2»/], { e1: { intentos: 9 }, e2: { intentos: 10 }, e3: { intentos: 9 } }],
    ['una salida de condición con dos conexiones', 'inicio > c1\nc1:si > fin fin2\nc1:no > fin3', [/^c1: Deja una sola conexión en la salida «Sí»/]],
    ['un trabajador sin Unir', 'inicio > o1\no1 > p1 p2\np1 > u1\np2 > fin2\nu1 > fin', [/^p2: .*directamente a un nodo Unir/]],
    ['un trabajador que sigue por otro nodo', 'inicio > o1\no1 > p1\np1 > p2\np2 > u1\nu1 > fin', [/^p1: .*directamente a un nodo Unir/]],
    ['un trabajador que elige', 'inicio > o1\no1 > c1\nc1:si > u1\nc1:no > u1\nu1 > fin', [/^c1: .*no puede recibir tareas/]],
    ['un trabajador con otra entrada', 'inicio > o1 p1\no1 > p1\np1 > u1\nu1 > fin', [/^p1: .*quita sus otras conexiones/]],
    ['{{tarea}} fuera de un trabajador', 'inicio > p1\np1 > fin', [/^p1: .*\{\{tarea\}\}, que solo existe/], { p1: { texto: '{{ Tarea }}' } }],
    ['un resultado que aún no existe', 'inicio > p1 p2\np1 > u1\np2 > u1\nu1 > fin', [/^p1: .*usa \{\{P2\}\}, que trabaja a la vez/], { p1: { texto: '{{p2}}' } }],
    ['dos navegadores a la vez', 'inicio > g1 g2\ng1 > u1\ng2 > u1\nu1 > fin', [/^g2: .*el mismo navegador/], { g1: { servicio: 'web' }, g2: { servicio: 'web' } }],
    ['dos páginas a la vez con dos navegadores', 'inicio > g1 g2\ng1 > u1\ng2 > u1\nu1 > fin', [], { g1: { servicio: 'web', navegadores: 2 }, g2: { servicio: 'web', navegadores: 2 } }],
    ['tres páginas a la vez con dos navegadores', 'inicio > g1 g2 g3\ng1 > u1\ng2 > u1\ng3 > u1\nu1 > fin', [/^g1: .*usarían a la vez 3 navegadores y hay 2/], { g1: { servicio: 'web', navegadores: 2 }, g2: { servicio: 'web', navegadores: 2 }, g3: { servicio: 'web', navegadores: 2 } }],
    ['dos Unir que se esperan', 'inicio > p1 p2\np1 > u1\np2 > u2\nu1 > c1\nc1:si > fin\nc1:no > u2\nu2 > c2\nc2:si > fin2\nc2:no > u1', [/^u1: .*se esperarían el uno al otro/, /^u2: .*se esperarían/]],
    ['varias tareas en un navegador', 'inicio > o1\no1 > g1\ng1 > u1\nu1 > fin', [/^g1: .*solo hay un navegador/], { g1: { servicio: 'web' } }],
    ['varias tareas con tres navegadores', 'inicio > o1\no1 > g1\ng1 > u1\nu1 > fin', [], { g1: { servicio: 'web', navegadores: 3 } }],
    ...['Uno', '', Array.from({ length: 9 }, (_, i) => `R${i}`).join('\n')].map((rutas, i): [string, string, RegExp[], Record<string, Config>] => [
      `rutas ${i}`, 'inicio > p1\np1 > fin', [/^r1: .*entre 2 y 8 caminos con nombres distintos/], { r1: { rutas } }]),
  ]
  for (const [caso, lineas, esperados, config] of casos) {
    const f = dibujo(lineas, config)
    if (config?.r1) f.nodos.push({ id: 'r1', tipo: 'rutas', nombre: 'R1', x: 0, y: 0, notas: '', config: { ...configInicial('rutas'), ...config.r1 } })
    const hallados = avisos(f)
    for (const e of esperados) assert.ok(hallados.some((a) => e.test(a)), `${caso}: ${hallados.join('\n')}`)
    if (!config?.r1) assert.equal(hallados.length, esperados.length, `${caso}: ${hallados.join('\n')}`)
  }
  const repetidas = dibujo('inicio > r1\nr1:ruta_1 > fin\nr1:ruta_2 > fin', { r1: { rutas: 'Ventas\n ventas ' } })
  assert.match(avisos(repetidas).join(), /nombres distintos/)
  const vieja = dibujo('inicio > r1\nr1:ruta_1 > fin\nr1:ruta_2 > fin\nr1:ruta_3 > fin')
  vieja.nodos.find((n) => n.id === 'r1')!.config.rutas = 'A\nB'
  assert.match(avisos(vieja).join(), /una salida que ya no existe/)
  const reservado = dibujo('inicio > p1\np1 > fin')
  reservado.nodos.find((n) => n.id === 'p1')!.nombre = 'Tarea'
  assert.match(avisos(reservado).join(), /«Tarea» no puede usarse como nombre/)
})

/** Flujos al azar, siempre los mismos: lo que revisarFlujo acepta termina sin repetir nodos y lo que llama repetido lo es. */
test('flujos al azar: lo aceptado se ejecuta bien', async () => {
  let semilla = 7
  const azar = (n: number) => { semilla = (semilla * 48271) % 2147483647; return semilla % n }
  let aceptados = 0
  let conUnir = 0
  let repetidos = 0
  for (let i = 0; i < 1500 && aceptados < 60; i++) {
    const total = 4 + azar(7)
    const conCondiciones = azar(2) === 1
    const ids = Array.from({ length: total }, (_, k) => `${['p', 'u', 'u', conCondiciones ? 'c' : 'p'][azar(4)]}${k}`)
    const hacia = (k: number) => (k + 1 + azar(3) < total ? ids[Math.min(total - 1, k + 1 + azar(3))]! : azar(2) ? 'fin' : `fin${k}`)
    const lineas = ids.flatMap((id, k) => (id[0] === 'c' ? [`${id}:si > ${hacia(k)}`, `${id}:no > ${hacia(k)}`] : [`${id} > ${[...new Set([hacia(k), ...(azar(2) ? [hacia(k)] : [])])].join(' ')}`]))
    const f = dibujo(`inicio > ${[...new Set([ids[0]!, ids[azar(3)]!])].join(' ')}\n${lineas.join('\n')}`, Object.fromEntries(ids.filter((x) => x[0] === 'c').map((x) => [x, { valor: ['hola', 'zzz'][azar(2)]! }])))
    const alcanzados = new Set(['inicio'])
    for (const id of alcanzados) for (const c of f.conexiones) if (c.desde === id) alcanzados.add(c.hasta)
    f.nodos = f.nodos.filter((n) => alcanzados.has(n.id))
    f.conexiones = f.conexiones.filter((c) => alcanzados.has(c.desde))
    const problemas = avisos(f)
    if (problemas.length) {
      assert.ok(problemas.every((p) => /dos veces/.test(p)), problemas.join('\n'))
      // Sin condiciones, un nodo señalado recibe de verdad más de un camino.
      if (!conCondiciones) { repetidos++; for (const p of problemas) assert.ok(f.conexiones.filter((c) => c.hasta === p.split(':')[0]).length > 1, p) }
      continue
    }
    aceptados++
    const { hechos } = await correr(f)
    assert.equal(new Set(hechos).size, hechos.length, `${JSON.stringify(f.conexiones.map((c) => c.id))}\n${hechos}`)
    if (!conCondiciones) assert.equal(hechos.length, f.nodos.length)
    if (hechos.some((h) => h[0] === 'u')) conUnir++
  }
  assert.ok(aceptados >= 60 && conUnir > 20 && repetidos > 20, `${aceptados} ${conUnir} ${repetidos}`)
})

test('las decisiones aguantan respuestas imperfectas y no aceptan otra cosa', async () => {
  const llamadas: string[] = []
  const falso = (...dice: string[]) => ({ invoke: async (m: { text: string }[]) => { llamadas.push(m.map((x) => x.text).join('\n')); return { text: dice.shift() ?? '' } } }) as unknown as Parameters<typeof elegir>[0]
  const rutas = ['Ventas', 'Atención técnica', '"; process.exit(1) //']
  for (const [dicho, espera] of [['Ventas', 'Ventas'], [' "ventas".\n', 'Ventas'], ['ATENCION TECNICA', 'Atención técnica'], [rutas[2]!, rutas[2]!]]) assert.equal(await elegir(falso(dicho!), rutas, '', 'x'), espera)
  for (const malo of ['', 'Ventas, Atención técnica', 'ruta_1', '...']) await assert.rejects(elegir(falso(malo, malo, 'Ventas'), rutas, '', 'x'), /no eligió ninguno/)
  assert.deepEqual(await evaluar(falso('```json\n{"cumple": true, "comentarios": "bien {así}"}\n```'), 'c', 'x'), { cumple: true, comentarios: 'bien {así}' })
  for (const malo of ['sí', '{"cumple": "true", "comentarios": ""}', '{"cumple": false, "comentarios": " "}', '{', 'null']) await assert.rejects(evaluar(falso(malo, malo), 'c', 'x'), /no dijo con claridad/)
  const tareas = (...t: [string, string][]) => JSON.stringify({ tareas: t.map(([trabajador, tarea]) => ({ trabajador, tarea })) })
  assert.deepEqual(await repartir(falso(tareas(['a', 'uno'], ['B', ' dos '])), ['A', 'B'], 2, 'x'), [{ trabajador: 0, tarea: 'uno' }, { trabajador: 1, tarea: 'dos' }])
  assert.deepEqual(await repartir(falso(tareas(['otro', 'uno'])), ['A'], 2, 'x'), [{ trabajador: 0, tarea: 'uno' }])
  for (const malo of [tareas(), tareas(['C', 'uno']), tareas(['A', '']), tareas(['A', '1'], ['A', '2'], ['A', '3']), '{"tareas": [null]}', '[]']) await assert.rejects(repartir(falso(malo, malo), ['A', 'B'], 2, 'x'), /no repartió/)
  // La marca es distinta en cada llamada: el texto no puede cerrarla.
  llamadas.length = 0
  await elegir(falso('Ventas'), rutas, '', 'TEXTO')
  await elegir(falso('Ventas'), rutas, '', 'TEXTO')
  const marcas = llamadas.map((l) => l.match(/\[([\w-]{36})\]\nTEXTO\n\[\1\]$/)![1])
  assert.notEqual(marcas[0], marcas[1])
})

test('los nombres y las tareas no se convierten en código', async () => {
  const ataque = '"+INYECTADO+"\\`${INYECTADO}`*/ \u2028INYECTADO '
  const f = dibujo('inicio > r1\nr1:ruta_1 > o1\nr1:ruta_2 > e1\no1 > m1\nm1 > u1\nu1 > fin\ne1:si > fin\ne1:no > e1', { r1: { rutas: `${ataque}1\n${ataque}2`, criterio: ataque }, e1: { criterio: ataque }, o1: { objetivo: ataque }, m1: { mensaje: `{{tarea}}${ataque}` } })
  for (const n of f.nodos) n.nombre = `${ataque.replace(/[{}]/g, '')} ${n.id}`
  assert.deepEqual(avisos(f), [])
  const codigo = crearGrafo(f)
  assert.doesNotMatch(codigo.replace(/"(?:[^"\\\n]|\\.)*"|\/\/[^\n\r\u2028\u2029]*/g, ''), /INYECTADO/)
  assert.equal(await comprobar(crearProyecto(f)), '')
})

test('ordenar no solapa nodos y dibuja las vueltas por debajo', () => {
  for (const { titulo, crear } of EJEMPLOS) {
    const f = crear()
    assert.ok(f.nodos.length <= 8, titulo)
    f.nodos.forEach((a, i) => f.nodos.slice(i + 1).forEach((b) => assert.ok(Math.abs(a.x - b.x) >= 250 || Math.abs(a.y - b.y) >= 140, `${titulo}: ${a.id} y ${b.id}`)))
    for (const c of f.conexiones) {
      const [desde, hasta] = [c.desde, c.hasta].map((id) => f.nodos.find((n) => n.id === id)!)
      if (desde!.x < hasta!.x) assert.ok(!c.ladoDesde && !c.ladoHasta, c.id)
      else assert.ok(c.ladoDesde && c.ladoHasta === 'abajo', c.id)
    }
  }
  const largo = ordenar(dibujo('inicio > p1 u1\np1 > p2\np2 > u1\nu1 > fin'))
  assert.deepEqual(['inicio', 'p1', 'p2', 'u1', 'fin'].map((id) => largo.nodos.find((n) => n.id === id)!.x / 270), [0, 1, 2, 3, 4])
  assert.ok(Object.keys(TIPOS).filter((t) => t !== 'prompt').every((t) => EJEMPLOS.some((e) => e.crear().nodos.some((n) => n.tipo === t))), 'los ejemplos usan todos los nodos menos Prompt')
  assert.deepEqual(salidasDe(EJEMPLOS[5]!.crear().nodos.find((n) => n.tipo === 'rutas')!).map(([s]) => s), ['ruta_1', 'ruta_2', 'ruta_3'])
})
