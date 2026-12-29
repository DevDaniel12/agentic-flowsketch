import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { EJEMPLOS, vacio } from '../shared/ejemplos.ts'
import { Aviso, leerFlujo, nombreArchivo, renovarNombres, revisarFlujo, TIPOS, traducirReferencias, type Flujo } from '../shared/flujo.ts'

type Suelto = Record<string, any>
const copia = (f: Flujo = EJEMPLOS[0]!.crear()): Suelto => JSON.parse(JSON.stringify(f))
const nodo = (f: Suelto, id: string): Suelto => f.nodos.find((n: Suelto) => n.id === id)

test('un flujo guardado se lee igual y los ejemplos están completos', () => {
  for (const f of [...EJEMPLOS.map((e) => e.crear()), vacio()]) {
    assert.deepEqual(leerFlujo(copia(f)), f)
    assert.deepEqual(revisarFlujo(f), [])
  }
})

test('un flujo antiguo con tipo de búsqueda se abre y pierde ese campo', () => {
  for (const modo of ['palabras', 'significado', 7]) {
    const f = copia()
    nodo(f, 'buscar').config.modo = modo
    assert.deepEqual(leerFlujo(f), leerFlujo(copia(leerFlujo(f))))
    assert.ok(!('modo' in leerFlujo(f).nodos.find((n) => n.id === 'buscar')!.config))
  }
  assert.ok(!TIPOS.documentos.campos.some((c) => c.clave === 'modo'))
})

test('los datos con mala forma se rechazan con un aviso', () => {
  const cambios: ((f: Suelto) => void)[] = [
    (f) => { f.nodos = {} }, (f) => { f.nodos[0] = null }, (f) => { f.nombre = 5 }, (f) => { f.id = '../x' }, (f) => { delete f.conexiones },
    (f) => { f.nodos[1].id = f.nodos[0].id }, (f) => { f.nodos.push({ ...f.nodos[1], id: 'a"); process.exit(1)' }) }, (f) => { f.nodos.push({ ...f.nodos[1], id: '__proto__' }) },
    (f) => { nodo(f, 'fin').tipo = 'constructor' }, (f) => { nodo(f, 'fin').config = [] }, (f) => { nodo(f, 'fin').config.resultado = {} },
    (f) => { nodo(f, 'buscar').config.maximo = '5); process.exit(1' }, (f) => { nodo(f, 'buscar').config.maximo = null }, (f) => { nodo(f, 'buscar').config.maximo = 1e9 },
    (f) => { nodo(f, 'buscar').config.maximo = true }, (f) => { nodo(f, 'buscar').config.maximo = [5] }, (f) => { nodo(f, 'buscar').config.maximo = { toString: 1, valueOf: 1 } },
    (f) => { nodo(f, 'responder').config.proveedor = 'constructor' }, (f) => { nodo(f, 'hay').config.regla = '__proto__' },
    (f) => { nodo(f, 'fin').config.resultado = 'x'.repeat(20_001) }, (f) => { nodo(f, 'fin').nombre = 'x'.repeat(61) },
    (f) => { f.conexiones[0].hasta = 'nadie' }, (f) => { f.conexiones[0].salida = 'toString' }, (f) => { f.conexiones.push(f.conexiones[0]) },
    (f) => { f.conexiones[0].hasta = 'inicio' }, (f) => { f.nodos = Array(101).fill(f.nodos[0]) },
    (f) => { f.vueltas = 0 }, (f) => { f.vueltas = 51 }, (f) => { f.vueltas = 1.5 },
  ]
  for (const cambio of cambios) {
    const f = copia()
    cambio(f)
    assert.throws(() => leerFlujo(f), Aviso, String(cambio))
  }
  for (const dato of [null, undefined, 1, 'x', [], {}]) assert.throws(() => leerFlujo(dato), Aviso)
  const f = copia()
  nodo(f, 'buscar').config.maximo = '7'
  assert.equal(leerFlujo(f).nodos.find((n) => n.id === 'buscar')!.config.maximo, 7)
})

test('un flujo sin tope de vueltas recibe 15', () => {
  const { vueltas: _, ...sin } = copia()
  assert.equal(leerFlujo(sin).vueltas, 15)
  assert.equal(leerFlujo({ ...copia(), vueltas: 8 }).vueltas, 8)
})

test('un ciclo grande sin evaluador no rompe la revisión', () => {
  const nodos = [
    { id: 'inicio', tipo: 'inicio', nombre: 'Inicio', x: 0, y: 0, notas: '', config: { pregunta: '¿Qué?' } },
    { id: 'c1', tipo: 'condicion', nombre: 'C1', x: 0, y: 0, notas: '', config: { texto: '{{anterior}}', regla: 'vacio' } },
    ...Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, tipo: 'prompt', nombre: `P${i}`, x: 0, y: 0, notas: '', config: { texto: '{{anterior}}' } })),
    { id: 'fin', tipo: 'fin', nombre: 'Fin', x: 0, y: 0, notas: '', config: { formato: 'texto', resultado: '{{anterior}}' } },
  ]
  const conexiones = [
    { desde: 'inicio', salida: 'salida', hasta: 'p0' },
    ...Array.from({ length: 19 }, (_, i) => ({ desde: `p${i}`, salida: 'salida', hasta: `p${i + 1}` })),
    { desde: 'p19', salida: 'salida', hasta: 'c1' },
    { desde: 'c1', salida: 'no', hasta: 'p0' },
    { desde: 'c1', salida: 'si', hasta: 'fin' },
  ]
  const f = leerFlujo({ version: 1, id: 'ciclo', nombre: 'Ciclo', langsmith: false, vueltas: 50, nodos, conexiones })
  assert.doesNotThrow(() => revisarFlujo(f))
})

test('un flujo de otra versión se rechaza, y uno sin versión se abre', () => {
  for (const version of [2, 0, '1', null]) assert.throws(() => leerFlujo({ ...copia(), version }), /otra versión de FlowSketch/)
  const { version: _, ...sin } = copia()
  assert.equal(leerFlujo(sin).version, 1)
})

test('se admiten 100 nodos y 300 conexiones, y ni uno más', () => {
  const con = (nodos: number, conexiones: number) => ({
    ...vacio(),
    nodos: Array.from({ length: nodos }, (_, i) => ({ id: `n${i}`, tipo: 'prompt', nombre: `n${i}`, config: {} })),
    conexiones: Array.from({ length: conexiones }, (_, i) => ({ desde: `n${i % 20}`, salida: 'salida', hasta: `n${Math.floor(i / 20)}` })),
  })
  const leido = leerFlujo(con(100, 300))
  assert.deepEqual([leido.nodos.length, leido.conexiones.length], [100, 300])
  assert.throws(() => leerFlujo(con(101, 0)), /La lista de nodos tiene demasiados elementos \(máximo 100\)/)
  assert.throws(() => leerFlujo(con(100, 301)), /La lista de conexiones tiene demasiados elementos \(máximo 300\)/)
})

test('los campos desconocidos no pasan al flujo', () => {
  const f = copia()
  f.apiKey = 'secreto'
  nodo(f, 'responder').token = 'secreto'
  nodo(f, 'responder').config.apiKey = 'secreto'
  assert.ok(!JSON.stringify(leerFlujo(f)).includes('secreto'))
})

test('una carpeta de documentos relativa no puede salir del proyecto', () => {
  for (const carpeta of ['../x', 'a/../../x', 'C:x', '..\\x', '.credenciales', 'a/.git', 'b\n../a', 'a/.. /b']) {
    const f = EJEMPLOS[0]!.crear()
    f.nodos.find((n) => n.id === 'buscar')!.config.origen = carpeta
    assert.match(revisarFlujo(f).map((p) => p.mensaje).join(), /debe estar dentro del proyecto/, JSON.stringify(carpeta))
  }
  for (const carpeta of ['mis docs/ñ', 'x'.repeat(200)]) {
    const f = EJEMPLOS[0]!.crear()
    f.nodos.find((n) => n.id === 'buscar')!.config.origen = carpeta
    assert.deepEqual(revisarFlujo(f), [])
  }
})

test('un flujo antiguo con un nodo «Tarea» se abre con otro nombre y sus referencias lo siguen', () => {
  const nodo = (id: string, tipo: string, nombre: string, config = {}) => ({ id, tipo, nombre, x: 0, y: 0, config, notas: '' })
  const viejo = (...mas: ReturnType<typeof nodo>[]) => leerFlujo({
    id: 'viejo', nombre: 'Viejo', nodos: [nodo('inicio', 'inicio', 'Inicio'), nodo('a', 'prompt', 'Tarea', { texto: 'x' }), nodo('b', 'prompt', 'Dos', { texto: '{{ TAREA }} {{tarea}} {{Inicio}}' }), nodo('fin', 'fin', 'Fin'), ...mas],
    conexiones: [{ desde: 'inicio', salida: 'salida', hasta: 'a' }, { desde: 'a', salida: 'salida', hasta: 'b' }, { desde: 'b', salida: 'salida', hasta: 'fin' }],
  })
  assert.equal(revisarFlujo(viejo()).length, 2)
  const f = renovarNombres(viejo())
  assert.deepEqual(revisarFlujo(f), [])
  assert.deepEqual([f.nodos[1]!.nombre, f.nodos[2]!.config.texto], ['Tarea 1', '{{Tarea 1}} {{Tarea 1}} {{Inicio}}'])
  assert.equal(renovarNombres(f), f)
  assert.equal(renovarNombres(viejo(nodo('c', 'prompt', 'tarea 1'))).nodos[1]!.nombre, 'Tarea 2')
  // Con un orquestador, {{tarea}} es la que él reparte.
  const nuevo = viejo(nodo('o', 'orquestador', 'Jefe'))
  assert.equal(renovarNombres(nuevo), nuevo)
})

test('las referencias admiten espacios y mayúsculas, y señalan las que no existen', () => {
  const { nodos } = EJEMPLOS[0]!.crear()
  assert.equal(traducirReferencias('{{ BUSCAR }} {{Entrada}} {{ ¿No hay resultados? }} {{otro}} {{{buscar}}}', nodos), '{{buscar}} {{entrada}} {{hay}} {{otro}} {{{buscar}}}')
  const f = EJEMPLOS[0]!.crear()
  f.nodos.find((n) => n.id === 'fin')!.config.resultado = '{{ constructor }}'
  assert.deepEqual(revisarFlujo(f), [{ nodo: 'fin', mensaje: '«Fin» usa {{constructor}}, que no existe.' }])
})

// Va en otro proceso: una expresión lenta bloquea el suyo, y solo desde fuera se puede cortar y dar por fallada.
const LENTOS = `
import { vacio } from ${JSON.stringify(pathToFileURL(`${import.meta.dirname}/../shared/ejemplos.ts`).href)}
import { leerFlujo, revisarFlujo, traducirReferencias } from ${JSON.stringify(pathToFileURL(`${import.meta.dirname}/../shared/flujo.ts`).href)}
for (const t of ['{{' + ' '.repeat(19998), '{{ '.repeat(6666), '{'.repeat(20000), '{{a' + ' '.repeat(19997), '{{' + ' a'.repeat(9999), '{{z}}'.repeat(4000)]) {
  const f = vacio()
  for (let i = 0; i < 90; i++) f.nodos.push({ id: 'n' + i, tipo: 'prompt', nombre: i === 89 ? 'z' : 'n' + i, x: 0, y: 0, config: { texto: t }, notas: '' })
  const { nodos } = leerFlujo(f)
  revisarFlujo(f)
  for (const n of nodos) traducirReferencias(String(n.config.texto ?? ''), nodos)
}
console.log('terminado')`
test('ningún texto admitido congela la revisión', async () => {
  const salida = await new Promise((listo) => execFile(process.execPath, ['--input-type=module', '-e', LENTOS], { timeout: 30_000, killSignal: 'SIGKILL' }, (error, texto) => listo(error ? `Fallo o más de 30 s: ${error.message.slice(-300)}` : texto.trim())))
  assert.equal(salida, 'terminado')
})

test('el nombre de archivo nunca es una ruta ni un nombre reservado', () => {
  assert.equal(nombreArchivo('../../Año Nuevo\\x'), 'ano-nuevo-x')
  assert.equal(nombreArchivo('CON'), 'flujo-con')
  assert.equal(nombreArchivo('../..'), '')
})
