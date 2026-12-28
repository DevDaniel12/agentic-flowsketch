// La IA que dibuja frente a los nodos con varios caminos, con respuestas fijas.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dibujar, programar, type IA, type Pedido } from '../server/ia.ts'
import { EJEMPLOS } from '../shared/ejemplos.ts'
import { revisarFlujo } from '../shared/flujo.ts'

type Visto = { nombre: string; nodos: { id: string; tipo: string; nombre: string; notas: string; config: Record<string, string | number> }[]; conexiones: { desde: string; salida: string; hasta: string }[] }
/** Una IA que devuelve lo que ve en el mensaje, con los cambios de cada intento. */
function eco(...cambios: ((v: Visto) => void)[]): IA & { pedidos: Pedido[] } {
  const pedidos: Pedido[] = []
  return { nombre: 'eco', pedidos, async pedir(p) {
    const v = JSON.parse(p.mensaje.slice('Flujo actual:\n'.length, p.mensaje.indexOf('\n\nPetición:\n'))) as Visto
    cambios[pedidos.push(p) - 1]?.(v)
    return { ...v, explicacion: 'Hecho.', pendientes: [], nodos: v.nodos.map((n) => ({ ...n, config: Object.entries(n.config).map(([clave, valor]) => ({ clave, valor: String(valor) })) })) }
  } }
}
const conRutas = () => EJEMPLOS.map((e) => e.crear()).find((f) => f.nodos.some((n) => n.tipo === 'rutas'))!

test('todos los ejemplos se pueden cambiar con la IA a la primera', async () => {
  for (const { crear } of EJEMPLOS) {
    const actual = crear()
    const ia = eco((v) => { v.nombre = 'Otro nombre' })
    const { flujo } = await dibujar(ia, actual, 'Cambia el nombre')
    assert.equal(ia.pedidos.length, 1, `${actual.nombre}: ${ia.pedidos[1]?.mensaje.slice(-300)}`)
    assert.equal(flujo.nombre, 'Otro nombre')
    assert.deepEqual(flujo.conexiones.map((c) => c.id), actual.conexiones.map((c) => c.id))
    assert.deepEqual(revisarFlujo(flujo), [])
  }
})

test('los caminos de un nodo Rutas van por su nombre, y uno que no existe se explica', async () => {
  const actual = conRutas()
  const rutas = actual.nodos.find((n) => n.tipo === 'rutas')!
  const [primero] = String(rutas.config.rutas).split('\n')
  const ia = eco((v) => { v.conexiones.find((c) => c.salida === primero)!.salida = 'Inventado' })
  const { flujo } = await dibujar(ia, actual, 'x')
  assert.ok(ia.pedidos[0]!.mensaje.includes(`"salida":${JSON.stringify(primero)}`))
  assert.match(ia.pedidos[1]!.mensaje, /no tiene la salida «Inventado»\. Tiene: «/)
  assert.ok(ia.pedidos[1]!.mensaje.includes(`«${primero}»`))
  assert.deepEqual(flujo.conexiones.map((c) => c.id), actual.conexiones.map((c) => c.id))
})

test('la IA sabe que una salida puede ir a varios nodos y qué funciones existen', async () => {
  const ia = eco()
  await dibujar(ia, conRutas(), 'x')
  assert.match(ia.pedidos[0]!.sistema, /- rutas: .*Salidas: el nombre de cada camino\./)
  assert.match(ia.pedidos[0]!.sistema, /puede ir a varios nodos, que trabajan a la vez/)
  assert.doesNotMatch(ia.pedidos[0]!.sistema, /Cada salida de cada nodo lleva una sola conexión/)
  const f = conRutas()
  f.nodos.find((n) => n.tipo === 'rutas')!.notas = 'Elige siempre el primero'
  let mensaje = ''
  await assert.rejects(programar({ nombre: 'x', async pedir(p) { mensaje = p.mensaje; return { resumen: '', funciones: [] } } }, f, async () => ''))
  for (const parte of ['eleccion(id', 'elegir(modelo', 'origenes: string[]', 'tarea: string; salidas']) assert.ok(mensaje.includes(parte), parte)
})
