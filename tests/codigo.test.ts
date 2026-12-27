import assert from 'node:assert/strict'
import { test } from 'node:test'
import { comprobar } from '../server/proyecto.ts'
import { crearGrafo, crearProyecto } from '../server/codigo.ts'
import { EJEMPLOS, vacio } from '../shared/ejemplos.ts'
import type { Flujo } from '../shared/flujo.ts'

const sinErrores = async (f: Flujo) => assert.equal(await comprobar(crearProyecto(f)), '')
const con = (i: number, cambio: (f: Flujo) => void) => { const f = EJEMPLOS[i]!.crear(); cambio(f); return f }
const nodo = (f: Flujo, id: string) => f.nodos.find((n) => n.id === id)!

test('los ejemplos, y entre ellos los ocho nodos, crean código con tipos correctos', { concurrency: true }, async (t) => {
  await Promise.all([
    ...EJEMPLOS.map((e) => t.test(e.titulo, () => sinErrores(e.crear()))),
    t.test('vacío', () => sinErrores(vacio())),
    t.test('variantes: IA decide, otros proveedores, significado, web y Drive completos', async () => {
      await sinErrores(con(0, (f) => {
        Object.assign(nodo(f, 'hay').config, { regla: 'ia', pregunta: '¿Está vacío?', proveedor: 'openai', modelo: 'm' })
        Object.assign(nodo(f, 'responder').config, { proveedor: 'google', modelo: 'm' })
        nodo(f, 'buscar').config.modo = 'significado'
      }))
      await sinErrores(con(2, (f) => { nodo(f, 'web').config.permisoWeb = 'todo'; nodo(f, 'drive').config.permiso = 'todo' }))
    }),
  ])
})

test('el texto de un flujo no puede convertirse en código', async () => {
  const malo = '"); process.exit(1); ("`${process.exit(1)}` */ \u2028 \\'
  const f = con(0, (x) => {
    x.nombre = 'a\u2028process.exit(1)\nprocess.exit(1)'
    for (const n of x.nodos) for (const c of ['mensaje', 'sistema', 'resultado', 'pregunta', 'consulta', 'texto', 'modelo']) if (c in n.config) n.config[c] = malo
  })
  const codigo = crearGrafo(f)
  assert.ok(!/^\s*process/m.test(codigo))
  assert.equal(await comprobar({ ...crearProyecto(f) }), '')
})

test('LangSmith solo se activa si se pide y los permisos son mínimos', () => {
  const f = EJEMPLOS[2]!.crear()
  assert.match(crearProyecto(f)['.env.example']!, /^LANGSMITH_TRACING=false$/m)
  assert.match(crearProyecto({ ...f, langsmith: true })['.env.example']!, /^LANGSMITH_TRACING=true$/m)
  assert.match(crearProyecto(f)['src/lib/permisos.ts']!, /drive\.readonly[^]*drive\.file/)
  assert.ok(!('src/lib/gmail.ts' in crearProyecto(f)))
})

test('un flujo incompleto no crea código', () => {
  assert.throws(() => crearProyecto(con(0, (f) => { f.conexiones.pop() })), /Conecta/)
})
