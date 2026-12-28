import assert from 'node:assert/strict'
import test from 'node:test'
import { EJEMPLOS } from '../shared/ejemplos.ts'
import { configInicial, LADOS, leerFlujo, type Flujo } from '../shared/flujo.ts'
import { abrir, cambiarSalida, configurar, hayCambios, nodoNuevo, nombreMalo, ponerCampo, ponerLista, reducir, type Editor } from '../web/estado.ts'

const base = (): Flujo => leerFlujo({
  id: 'prueba', nombre: 'Prueba', langsmith: false,
  nodos: [
    { id: 'inicio', tipo: 'inicio', nombre: 'Inicio', x: 0, y: 0, config: {}, notas: '' },
    { id: 'a', tipo: 'prompt', nombre: 'Uno', x: 0, y: 0, config: { texto: '{{entrada}}' }, notas: '' },
    { id: 'b', tipo: 'prompt', nombre: 'Dos', x: 0, y: 0, config: { texto: '{{Uno}} {{entrada}}' }, notas: '' },
  ],
  conexiones: [],
})
const texto = (f: Flujo, id: string) => f.nodos.find((n) => n.id === id)!.config.texto

test('renombrar letra a letra cambia las referencias al nodo', () => {
  let e = abrir(base(), true)
  for (const nombre of ['T', 'Tr', 'Tres']) e = reducir(e, { tipo: 'renombrar', id: 'a', nombre })
  assert.equal(texto(e.flujo, 'b'), '{{Tres}} {{entrada}}')
})

test('dejar un nombre repetido o reservado no cambia las referencias de otros nodos', () => {
  for (const nombre of ['Uno', 'Entrada']) {
    const f = base()
    f.nodos.find((n) => n.id === 'b')!.nombre = nombre
    const e = reducir(abrir(f, true), { tipo: 'renombrar', id: 'b', nombre: 'Otro' })
    assert.equal(texto(e.flujo, 'b'), '{{Uno}} {{entrada}}')
  }
})

test('lo que dibuja la IA se puede deshacer y no toca lo guardado', () => {
  const antes = abrir(base(), true)
  const nuevo: Flujo = { ...antes.flujo, nodos: antes.flujo.nodos.slice(0, 2) }
  const despues = reducir({ ...antes, seleccion: ['b'] }, { tipo: 'redibujar', flujo: nuevo })
  assert.deepEqual([despues.flujo, despues.guardado, despues.enDisco, despues.seleccion], [nuevo, antes.flujo, true, []])
  assert.ok(hayCambios(despues))
  assert.notEqual(despues.apertura, antes.apertura)
  const deshecho = reducir(despues, { tipo: 'redibujar', flujo: antes.flujo })
  assert.equal(deshecho.flujo, antes.flujo)
  assert.ok(!hayCambios(deshecho))
  // Una respuesta que llega cuando ya hay otro flujo abierto no lo reemplaza.
  assert.equal(reducir(antes, { tipo: 'redibujar', flujo: { ...nuevo, id: 'otro' } }), antes)
})

test('un nombre vacío, repetido o reservado se rechaza', () => {
  const { nodos } = base()
  for (const nombre of [' ', 'dos', 'ENTRADA', 'anterior', 'a{b']) assert.ok(nombreMalo(nodos, 'a', nombre), nombre)
  for (const nombre of ['Uno', 'uno ', 'Tres']) assert.equal(nombreMalo(nodos, 'a', nombre), undefined, nombre)
})

test('un flujo con ids o posiciones raras no rompe el lienzo', { timeout: 5000 }, () => {
  const f = base()
  const raro = leerFlujo({ ...f, nodos: f.nodos.map((n) => (n.id === 'a' ? { ...n, id: 'constructor', y: 1e18 } : n)) })
  const e = abrir(raro, true)
  assert.equal(e.arrastre.constructor, undefined)
  assert.equal(e.medidas.constructor, undefined)
  const lejos = raro.nodos.find((n) => n.id === 'constructor')!
  assert.ok(Number.isFinite(nodoNuevo(raro, 'modelo', lejos).y))
})

test('los ejemplos abiertos no tienen nombres que el editor rechace', () => {
  for (const { crear } of EJEMPLOS) { const f = crear(); for (const n of f.nodos) assert.equal(nombreMalo(f.nodos, n.id, n.nombre), undefined, n.nombre) }
})

test('un nodo nuevo no repite un nombre que solo cambia en las mayúsculas', () => {
  const f = base()
  f.nodos.find((n) => n.id === 'a')!.nombre = 'modelo'
  assert.equal(nodoNuevo(f, 'modelo', { x: 0, y: 0 }).nombre, 'Modelo 2')
})

test('una salida sin nombre va a varios nodos y un camino a uno solo; al quitar un camino se va su conexión', () => {
  let f = base()
  f.nodos.push({ id: 'r', tipo: 'rutas', nombre: 'Elegir', x: 0, y: 0, config: configInicial('rutas'), notas: '' })
  let e = abrir(f, true)
  const une = (source: string, target: string) => { e = arrastrar(e, source, 'derecha', target, 'izquierda') }
  une('inicio', 'a')
  une('inicio', 'r')
  une('r', 'a')
  une('r', 'a')
  une('r', 'b')
  assert.equal(e.aviso, undefined)
  une('r', 'b')
  assert.match(e.aviso!, /Todas las salidas de «Elegir» ya están conectadas\. Añade otro camino/)
  assert.deepEqual(e.flujo.conexiones.map((c) => c.id), ['inicio-salida-a', 'inicio-salida-r', 'r-ruta_1-a', 'r-ruta_2-a', 'r-ruta_3-b'])
  assert.equal(reducir(e, { tipo: 'cerrarAviso' }).aviso, undefined)
  f = configurar(e.flujo, 'r', (n) => ({ config: { ...n.config, rutas: 'Ventas\nSoporte' } }))
  assert.deepEqual(f.conexiones.map((c) => c.id), ['inicio-salida-a', 'inicio-salida-r', 'r-ruta_1-a', 'r-ruta_2-a'])
  leerFlujo(f)
})

const arrastrar = (e: Editor, source: string, sourceHandle: string, target: string, targetHandle: string, id?: string) =>
  reducir(e, { tipo: 'conectar', conexion: { source, sourceHandle, target, targetHandle }, id })

test('cualquier lado se une con cualquier otro, y se conserva al guardar y abrir', () => {
  for (const de of LADOS) for (const a of LADOS) {
    const e = arrastrar(abrir(base(), true), 'a', de, 'b', a)
    assert.deepEqual(leerFlujo(JSON.parse(JSON.stringify(e.flujo))).conexiones, [{ id: 'a-salida-b', desde: 'a', salida: 'salida', hasta: 'b', ladoDesde: de, ladoHasta: a }])
  }
  // Repetir una conexión solo cambia sus lados. Al Inicio y a uno mismo no se llega.
  let e = arrastrar(arrastrar(abrir(base(), true), 'a', 'abajo', 'b', 'arriba'), 'a', 'derecha', 'b', 'abajo')
  assert.deepEqual(e.flujo.conexiones.map((c) => [c.ladoDesde, c.ladoHasta]), [['derecha', 'abajo']])
  for (const destino of ['inicio', 'a']) assert.equal(arrastrar(e, 'a', 'arriba', destino, 'arriba').flujo, e.flujo)
  // Llevar un extremo a otro nodo cambia el id y la conexión sigue elegida.
  e = arrastrar({ ...e, seleccion: ['a-salida-b'] }, 'inicio', 'abajo', 'b', 'abajo', 'a-salida-b')
  assert.deepEqual([e.flujo.conexiones.map((c) => c.id), e.seleccion], [['inicio-salida-b'], ['inicio-salida-b']])
  e = arrastrar(e, 'inicio', 'derecha', 'a', 'arriba')
  const igual = arrastrar(e, 'inicio', 'derecha', 'b', 'arriba', 'inicio-salida-a')
  assert.equal(igual.flujo, e.flujo)
  assert.match(igual.aviso!, /ya están conectados/)
})

test('en Rutas, cada conexión sigue a su camino al ordenarlos, quitarlos o cambiarles el nombre', () => {
  const f = base()
  f.nodos.push({ id: 'r', tipo: 'rutas', nombre: 'Elegir', x: 0, y: 0, config: { ...configInicial('rutas'), rutas: 'Uno\nDos\nTres' }, notas: '' })
  const une = (salida: `ruta_${number}`, hasta: string) => ({ id: `r-${salida}-${hasta}`, desde: 'r', salida, hasta })
  f.conexiones = [une('ruta_1', 'a'), une('ruta_2', 'b'), une('ruta_3', 'a')]
  const tras = (...e: [string, number?][]) => {
    const s = leerFlujo(ponerLista(f, 'r', 'rutas', e.map(([texto, antes]) => ({ texto, antes }))))
    const rutas = String(s.nodos.at(-1)!.config.rutas).split('\n')
    return Object.fromEntries(s.conexiones.map((c) => [rutas[Number(c.salida.slice(5)) - 1], c.hasta]))
  }
  assert.deepEqual(tras(['Dos', 1], ['Tres', 2]), { Dos: 'b', Tres: 'a' })
  assert.deepEqual(tras(['Tres', 2], ['Dos', 1], ['Uno', 0]), { Tres: 'a', Dos: 'b', Uno: 'a' })
  assert.deepEqual(tras(['Nuevo'], ['Uno', 0], ['Otro', 1], ['Tres', 2]), { Uno: 'a', Otro: 'b', Tres: 'a' })
  // Elegir una salida en uso las intercambia.
  assert.deepEqual(cambiarSalida(f, 'r-ruta_1-a', 'ruta_2').conexiones.map((c) => c.id), ['r-ruta_2-a', 'r-ruta_1-b', 'r-ruta_3-a'])
})

test('al cambiar de proveedor no se queda el modelo de otro', () => {
  const f = base()
  f.nodos.push({ id: 'm', tipo: 'modelo', nombre: 'M', x: 0, y: 0, config: configInicial('modelo'), notas: '' })
  const con = (p: string, g = f) => ponerCampo(g, 'm', 'proveedor', p)
  assert.equal(con('openai').nodos.at(-1)!.config.modelo, '')
  assert.equal(con('anthropic', con('openai')).nodos.at(-1)!.config.modelo, configInicial('modelo').modelo)
})

test('«Tarea» no sirve como nombre', () => {
  assert.ok(nombreMalo(base().nodos, 'a', 'Tarea'))
})

test('un flujo guardado con el campo anterior conserva su carpeta', () => {
  const f = leerFlujo({ ...base(), nodos: [{ id: 'd', tipo: 'documentos', nombre: 'D', x: 0, y: 0, config: { carpeta: 'mis papeles' }, notas: '' }] })
  assert.equal(f.nodos[0]!.config.origen, 'mis papeles')
})
