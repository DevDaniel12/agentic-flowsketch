import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EJEMPLOS, vacio } from '../shared/ejemplos.ts'
import { Aviso, leerFlujo, nombreArchivo, revisarFlujo, TIPOS, traducirReferencias, type Flujo } from '../shared/flujo.ts'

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
    (f) => { nodo(f, 'responder').config.proveedor = 'constructor' }, (f) => { nodo(f, 'hay').config.regla = '__proto__' },
    (f) => { nodo(f, 'fin').config.resultado = 'x'.repeat(20_001) }, (f) => { nodo(f, 'fin').nombre = 'x'.repeat(61) },
    (f) => { f.conexiones[0].hasta = 'nadie' }, (f) => { f.conexiones[0].salida = 'toString' }, (f) => { f.conexiones.push(f.conexiones[0]) },
    (f) => { f.conexiones[0].hasta = 'inicio' }, (f) => { f.nodos = Array(101).fill(f.nodos[0]) },
  ]
  for (const cambio of cambios) {
    const f = copia()
    cambio(f)
    assert.throws(() => leerFlujo(f), Aviso, String(cambio))
  }
  for (const dato of [null, undefined, 1, 'x', [], {}]) assert.throws(() => leerFlujo(dato), Aviso)
})

test('los campos desconocidos no pasan al flujo', () => {
  const f = copia()
  f.apiKey = 'secreto'
  nodo(f, 'responder').token = 'secreto'
  nodo(f, 'responder').config.apiKey = 'secreto'
  assert.ok(!JSON.stringify(leerFlujo(f)).includes('secreto'))
})

test('la carpeta de documentos no puede salir del proyecto', () => {
  for (const carpeta of ['../x', 'a/../../x', '/etc', 'C:/x', 'C:x', '..\\x', '.credenciales', 'a/.git', 'b\n../a', 'a/.. /b']) {
    const f = EJEMPLOS[0]!.crear()
    f.nodos.find((n) => n.id === 'buscar')!.config.origen = carpeta
    assert.match(revisarFlujo(f).map((p) => p.mensaje).join(), /debe estar dentro del proyecto/, JSON.stringify(carpeta))
  }
})

test('las referencias admiten espacios y mayúsculas, y señalan las que no existen', () => {
  const { nodos } = EJEMPLOS[0]!.crear()
  assert.equal(traducirReferencias('{{ BUSCAR }} {{Entrada}} {{ ¿No hay resultados? }} {{otro}} {{{buscar}}}', nodos), '{{buscar}} {{entrada}} {{hay}} {{otro}} {{{buscar}}}')
  const f = EJEMPLOS[0]!.crear()
  f.nodos.find((n) => n.id === 'fin')!.config.resultado = '{{ constructor }}'
  assert.deepEqual(revisarFlujo(f), [{ nodo: 'fin', mensaje: '«Fin» usa {{constructor}}, que no existe.' }])
})

test('ningún texto admitido congela la revisión', () => {
  const textos = [`{{${' '.repeat(19_998)}`, '{{ '.repeat(6666), '{'.repeat(20_000), `{{a${' '.repeat(19_997)}`, `{{${' a'.repeat(9999)}`, '{{z}}'.repeat(4000)]
  for (const t of textos) {
    const f = copia()
    for (let i = 0; i < 90; i++) f.nodos.push({ id: `n${i}`, tipo: 'prompt', nombre: i === 89 ? 'z' : `n${i}`, x: 0, y: 0, config: { texto: t }, notas: '' })
    const inicio = performance.now()
    const leido = leerFlujo(f)
    revisarFlujo(leido)
    for (const n of leido.nodos) traducirReferencias(String(n.config.texto ?? ''), leido.nodos)
    const tardo = performance.now() - inicio
    assert.ok(tardo < 2000, `${JSON.stringify(t.slice(0, 12))}: ${tardo} ms`)
  }
})

test('el nombre de archivo nunca es una ruta ni un nombre reservado', () => {
  assert.equal(nombreArchivo('../../Año Nuevo\\x'), 'ano-nuevo-x')
  assert.equal(nombreArchivo('CON'), 'flujo-con')
  assert.equal(nombreArchivo('../..'), '')
})
