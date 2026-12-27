import assert from 'node:assert/strict'
import test from 'node:test'
import { EJEMPLOS } from '../shared/ejemplos.ts'
import { leerFlujo, type Flujo } from '../shared/flujo.ts'
import { abrir, nodoNuevo, nombreMalo, reducir } from '../web/estado.ts'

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
