// Lo usa FlowSketch para ejecutar el flujo desde el editor y mostrar por dónde va. Para la terminal está index.ts.
import { Command, GraphRecursionError } from '@langchain/langgraph'
import type { Peticion } from './lib/aprobacion.ts'
import { entregar } from './lib/salida.ts'
import { cerrar, FORMATOS, grafo, MAX_PASOS, preparar as prepararNavegadores } from './grafo.ts'

const decir = (mensaje: object) => new Promise<void>((listo) => { if (process.connected) process.send!(mensaje, () => listo()); else listo() })

const parada = new AbortController()
const detenido = new Promise<never>((_, fallar) => parada.signal.addEventListener('abort', () => fallar(parada.signal.reason)))
detenido.catch(() => {})
// Si FlowSketch se cierra, el flujo no sigue solo.
process.once('disconnect', () => parada.abort(new Error('FlowSketch se cerró.')))

const esperas = new Map<string, (aprobado: boolean) => void>()
type Pedido = { entrada: string; hilo: string; continuar: boolean }
let empezar: (pedido: Pedido) => void
const entrada = new Promise<Pedido>((listo) => { empezar = listo })
process.on('message', (m: { tipo: string; entrada?: string; hilo?: string; continuar?: unknown; id?: string; aprobado?: unknown }) => {
  if (m.tipo === 'empezar') empezar({ entrada: m.entrada ?? '', hilo: m.hilo || crypto.randomUUID(), continuar: m.continuar === true })
  else if (m.tipo === 'parar') parada.abort(new Error('Lo detuviste.'))
  else if (m.tipo === 'responder') esperas.get(m.id!)?.(m.aprobado === true)
})

async function ejecutar(): Promise<void> {
  const pedido = await entrada
  await prepararNavegadores()
  const config = { configurable: { thread_id: pedido.hilo }, recursionLimit: MAX_PASOS, signal: parada.signal }
  const correr = async (dato: unknown) => {
    for await (const paso of await grafo.stream(dato as never, { ...config, streamMode: 'custom' })) await decir(paso as object)
  }
  let dato: unknown = { entrada: pedido.entrada }
  if (pedido.continuar) {
    const previo = await grafo.getState(config)
    if (previo.tasks.some((t) => t.interrupts.length)) dato = undefined
    else if (previo.next.length) dato = null
    else if (previo.values && Object.keys((previo.values as { resultados?: object }).resultados ?? {}).length) {
      return void await decir({ tipo: 'fin', entregas: await entregar(previo.values, FORMATOS) })
    }
  }
  for (;;) {
    if (dato !== undefined) await correr(dato)
    const estado = await grafo.getState(config)
    const peticiones = estado.tasks.flatMap((t) => t.interrupts)
    if (!peticiones.length) {
      if (estado.next.length) { dato = null; continue }
      return void await decir({ tipo: 'fin', entregas: await entregar(estado.values, FORMATOS) })
    }
    const respuestas = await Promise.all(peticiones.map(async ({ id, value }) => {
      const { titulo, detalle } = value as Peticion
      const aprobado = await new Promise<boolean>((listo) => { esperas.set(id!, listo); void decir({ tipo: 'aprobar', id, titulo, detalle }) })
      esperas.delete(id!)
      return [id!, { aprobado, detalle }] as const
    }))
    dato = new Command({ resume: Object.fromEntries(respuestas) })
  }
}

try {
  await Promise.race([ejecutar(), detenido])
} catch (error) {
  await decir({
    tipo: 'error',
    mensaje: error instanceof GraphRecursionError ? `El flujo pasó el límite de ${MAX_PASOS} pasos. Puede que dé vueltas sin fin: revisa qué condición termina cada vuelta.` : error instanceof Error ? error.message : String(error),
  })
} finally {
  await cerrar().catch(() => {})
  process.exit()
}
