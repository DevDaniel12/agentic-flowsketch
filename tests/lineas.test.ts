import assert from 'node:assert/strict'
import test from 'node:test'
import { EJEMPLOS } from '../shared/ejemplos.ts'
import { LADOS, leerFlujo, salidasDe, type Flujo } from '../shared/flujo.ts'
import { camino, trazar, type Caja, type Punto, type Union } from '../web/lineas.ts'

const caja = (x: number, y: number): Caja => ({ x, y, width: 200, height: 86 })
const cruza = (p: Punto[], c: Caja) => p.slice(1).some((b, i) => {
  const a = p[i]!
  return Math.max(a.x, b.x) > c.x && Math.min(a.x, b.x) < c.x + c.width && Math.max(a.y, b.y) > c.y && Math.min(a.y, b.y) < c.y + c.height
})
const deFlujo = (f: Flujo): [Map<string, Caja>, Union[]] => [new Map(f.nodos.map((n) => [n.id, caja(n.x, n.y)])), f.conexiones.map((c) => ({
  ladoDesde: 'derecha', ladoHasta: 'izquierda', ...c, texto: salidasDe(f.nodos.find((n) => n.id === c.desde)!).find(([s]) => s === c.salida)![1],
}))]

test('una línea sale y llega por su lado y no cruza ningún nodo', () => {
  const origen = caja(0, 0)
  for (const [x, y] of [[300, 0], [-300, 0], [0, 200], [0, -200], [300, 160], [-300, -160], [230, 40]] as const) {
    const destino = caja(x, y)
    const medio = caja(x / 2, Math.max(y, 0) + 260)
    for (const de of LADOS) for (const a of LADOS) {
      const p = camino(origen, de, destino, a, [origen, destino, medio])
      const caso = `${x},${y} ${de} → ${a}`
      for (const c of [origen, destino, medio]) assert.ok(!cruza(p, c), caso)
      const [ini, sig] = [p[0]!, p[1]!]
      const [ant, fin] = [p.at(-2)!, p.at(-1)!]
      const rumbo = (q: Punto, r: Punto) => (Math.abs(r.x - q.x) > Math.abs(r.y - q.y) ? (r.x > q.x ? 'derecha' : 'izquierda') : r.y > q.y ? 'abajo' : 'arriba')
      assert.equal(rumbo(ini, sig), de, caso)
      assert.equal(rumbo(fin, ant), a, caso)
    }
  }
})

test('en los ejemplos ninguna línea pasa por encima de un nodo', () => {
  for (const { titulo, crear } of EJEMPLOS) {
    const [cajas, uniones] = deFlujo(crear())
    for (const u of uniones) for (const c of cajas.values()) assert.ok(!cruza(camino(cajas.get(u.desde)!, u.ladoDesde, cajas.get(u.hasta)!, u.ladoHasta, [...cajas.values()]), c), `${titulo}: ${u.id}`)
  }
})

test('al mover un nodo, las líneas quedan igual que si se dibujaran de cero', () => {
  let s = 7
  const azar = () => (s = (s * 16807) % 2147483647) / 2147483647
  const uno = () => Math.floor(azar() * 15)
  const cajas = new Map(Array.from({ length: 15 }, (_, i) => [`n${i}`, caja(azar() * 1300, azar() * 800)]))
  const uniones = Array.from({ length: 20 }, (_, i): Union => { const a = uno(); return { id: `u${i}`, desde: `n${a}`, hasta: `n${(a + 1 + uno() % 14) % 15}`, ladoDesde: LADOS[uno() % 4]!, ladoHasta: LADOS[uno() % 4]!, texto: '' } })
  for (let i = 0; i < 30; i++) {
    const id = `n${uno()}`
    cajas.set(id, caja(azar() * 1300, azar() * 800))
    const movidas = trazar(cajas, uniones)
    trazar(new Map(), [])
    assert.deepEqual(movidas, trazar(cajas, uniones), `movimiento ${i}`)
    trazar(cajas, uniones)
  }
})

test('un flujo enorme, amontonado o muy lejano no deja parado el editor', { timeout: 20_000 }, () => {
  const nodos = Array.from({ length: 100 }, (_, i) => ({ id: `n${i}`, tipo: 'condicion', nombre: `N${i}`, x: (i * 137) % 900, y: (i * 251) % 600, config: {}, notas: '' }))
  const conexiones = Array.from({ length: 200 }, (_, i) => ({ desde: `n${i >> 1}`, salida: i % 2 ? 'si' : 'no', hasta: `n${(i * 7 + 3) % 100}`, ladoDesde: LADOS[i % 4], ladoHasta: LADOS[(i >> 2) % 4] }))
  const f = { id: 'x', nombre: 'X', nodos, conexiones }
  const inicio = Date.now()
  trazar(...deFlujo(leerFlujo(f)))
  trazar(...deFlujo(leerFlujo({ ...f, nodos: nodos.map((n, i) => ({ ...n, x: i % 2 ? 1e308 : -1e308, y: i % 3 ? 1e17 : -1e17 })) })))
  assert.ok(Date.now() - inicio < 10_000, `${Date.now() - inicio} ms`)
})
