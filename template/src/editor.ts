// Lo usa FlowSketch para ejecutar el flujo desde el editor y mostrar por dónde va. Para la terminal está index.ts.
import { Command, GraphRecursionError } from '@langchain/langgraph'
import type { Peticion } from './lib/aprobacion.ts'
import { entregar } from './lib/salida.ts'
import { cerrar, FORMATOS, grafo, MAX_PASOS } from './grafo.ts'

const decir = (mensaje: object) => new Promise<void>((listo) => { if (process.connected) process.send!(mensaje, () => listo()); else listo() })

const parada = new AbortController()
const detenido = new Promise<never>((_, fallar) => parada.signal.addEventListener('abort', () => fallar(parada.signal.reason)))
detenido.catch(() => {})
// Si FlowSketch se cierra, el flujo no sigue solo.
process.once('disconnect', () => parada.abort(new Error('FlowSketch se cerró.')))

const esperas = new Map<string, (aprobado: boolean) => void>()
let empezar: (entrada: string) => void
const entrada = new Promise<string>((listo) => { empezar = listo })
process.on('message', (m: { tipo: string; entrada?: string; id?: string; aprobado?: unknown }) => {
  if (m.tipo === 'empezar') empezar(m.entrada ?? '')
  else if (m.tipo === 'parar') parada.abort(new Error('Lo detuviste.'))
  else if (m.tipo === 'responder') esperas.get(m.id!)?.(m.aprobado === true)
})

async function ejecutar(): Promise<void> {
  const config = { configurable: { thread_id: crypto.randomUUID() }, recursionLimit: MAX_PASOS, signal: parada.signal }
  let dato: Parameters<typeof grafo.stream>[0] = { entrada: await entrada }
  for (;;) {
    for await (const paso of await grafo.stream(dato, { ...config, streamMode: 'custom' })) await decir(paso as object)
    const estado = await grafo.getState(config)
    const peticiones = estado.tasks.flatMap((t) => t.interrupts)
    if (!peticiones.length) return void await decir({ tipo: 'fin', entregas: await entregar(estado.values, FORMATOS) })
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
