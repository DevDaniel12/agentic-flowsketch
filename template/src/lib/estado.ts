import { Annotation, Command, isGraphInterrupt, Send, type LangGraphRunnableConfig } from '@langchain/langgraph'
import { acortar, enLinea } from './aprobacion.ts'

/** Lo que ve un nodo. Cada camino lleva su propia copia, así que lo que pasa en otro a la vez no la cambia. */
export type EstadoFlujo = {
  entrada: string
  /** El último contenido producido en este camino. Las condiciones y las aprobaciones no lo cambian. */
  anterior: string
  /** La tarea que repartió un orquestador. */
  tarea: string
  /** El resultado de cada nodo. La clave es el nombre de su función: `paso_<id>`. */
  salidas: Record<string, string>
  /** Las correcciones que lleva pedidas cada evaluador, con la misma clave `paso_<id>`. */
  vueltas: Record<string, number>
}
type Camino = EstadoFlujo & {
  /** Por dónde fue en cada reparto. Distingue a los caminos y les da un orden que no depende de cuál acaba antes. */
  rama: number[]
  paso: number
  /** En qué paso se guardó cada resultado de `salidas`, con la misma clave, para quedarse con el último al unir caminos. */
  guardado: Record<string, number>
  /** Quién produjo `anterior`: su `paso_<id>` y el nombre que tiene en el dibujo. */
  autor: { id: string; nombre: string }
  numero: number
  /** Cuántas veces se ejecutó cada Condición, Rutas o Aprobación de un ciclo, con la clave `paso_<id>`. */
  visitas: Record<string, number>
}
type Texto = { rama: number[]; titulo: string; texto: string }

const juntar = <T>(a: Record<string, T>, b: Record<string, T>): Record<string, T> => ({ ...a, ...b })
/** Lo que el flujo recuerda mientras avanza. */
export const Estado = Annotation.Root({
  entrada: Annotation<string>,
  /** Los caminos en marcha: en qué nodo está cada uno y, si espera en un nodo Unir, lo que trae. */
  caminos: Annotation<Record<string, { en: string; trae?: Camino }>, Record<string, { en: string; trae?: Camino } | null>>({
    reducer: (a, b) => Object.fromEntries(Object.entries({ ...a, ...b }).filter(([, c]) => c)) as Record<string, { en: string; trae?: Camino }>,
    default: () => ({}),
  }),
  /** Lo que entregó cada nodo Fin, por su `paso_<id>`. */
  resultados: Annotation<Record<string, Texto>>({ reducer: juntar, default: () => ({}) }),
})

/** Sustituye {{entrada}}, {{anterior}}, {{tarea}} y {{paso_<id>}} por sus valores, en una sola pasada. */
export function rellenar(plantilla: string, estado: EstadoFlujo): string {
  return plantilla.replace(/\{\{(\w+)\}\}/g, (_, clave: string) =>
    clave === 'entrada' || clave === 'anterior' || clave === 'tarea' ? estado[clave] : (estado.salidas[clave] ?? ''),
  )
}

/** Lo que devuelve un nodo: su resultado y, si decide, por qué salida sigue o qué tareas reparte. */
type Cambio = {
  salidas: Record<string, string>
  anterior?: string
  ruta?: string
  vueltas?: Record<string, number>
  tareas?: Tarea[]
}
export type Tarea = { trabajador: number; tarea: string }

export const contenido = (id: string, texto: string): Cambio => ({ anterior: texto, salidas: { [id]: texto } })
export const decision = (id: string, cumple: boolean): Cambio => ({ ruta: cumple ? 'si' : 'no', salidas: { [id]: cumple ? 'sí' : 'no' } })
export const eleccion = (id: string, rutas: string[], elegida: string): Cambio => ({ ruta: `ruta_${rutas.indexOf(elegida) + 1}`, salidas: { [id]: elegida } })
export const reparto = (id: string, trabajadores: string[], tareas: Tarea[]): Cambio =>
  ({ tareas, salidas: { [id]: tareas.map((t, i) => `${i + 1}. ${trabajadores[t.trabajador]}: ${t.tarea}`).join('\n') } })

/** Pide otra corrección mientras queden. Al llegar al límite sigue con la última versión y lo avisa. */
export function evaluacion(id: string, nombre: string, intentos: number, estado: EstadoFlujo, texto: string, { cumple, comentarios }: { cumple: boolean; comentarios: string }): Cambio {
  const vueltas = estado.vueltas[id] ?? 0
  const agotado = !cumple && vueltas >= intentos
  if (agotado) console.log(`\nAviso: «${enLinea(nombre)}» pidió ${intentos === 1 ? 'una corrección' : `${intentos} correcciones`} y el texto todavía no cumple. Se sigue con la última versión.`)
  const sigue = cumple || agotado
  return { ruta: sigue ? 'si' : 'no', anterior: texto, vueltas: { [id]: sigue ? 0 : vueltas + 1 }, salidas: { [id]: comentarios } }
}

const porRama = (a: { rama: number[] }, b: { rama: number[] }) => {
  const i = a.rama.findIndex((n, k) => n !== b.rama[k])
  return i < 0 ? 0 : a.rama[i]! - (b.rama[i] ?? -1)
}
const conTitulos = (textos: Texto[]) => textos.map((t) => `${t.titulo}:\n${t.texto}`).join('\n\n')
const clave = (c: Camino) => c.rama.join('.')

/** Convierte los caminos que llegan a un nodo Unir en uno solo, con los resultados de todos. */
function unirCaminos(llegan: Camino[]): Camino {
  const unido: Camino = { ...llegan[0]!, tarea: '', numero: 0, salidas: {}, vueltas: {}, guardado: {}, visitas: {} }
  for (const c of llegan) {
    unido.paso = Math.max(unido.paso, c.paso)
    for (const [id, n] of Object.entries(c.visitas ?? {})) unido.visitas[id] = Math.max(unido.visitas[id] ?? 0, n)
    for (const [id, paso] of Object.entries(c.guardado)) {
      if (paso <= (unido.guardado[id] ?? -1)) continue
      unido.guardado[id] = paso
      unido.salidas[id] = c.salidas[id]!
      unido.vueltas[id] = c.vueltas[id] ?? 0
    }
  }
  const textos = llegan.map((c) => ({ id: c.autor.id, rama: c.rama, titulo: c.numero ? `${c.autor.nombre} · tarea ${c.numero}` : c.autor.nombre, texto: c.anterior }))
  // Un nodo que hizo varias tareas tiene varios resultados: su referencia los contiene todos.
  for (const id of new Set(llegan.filter((c) => c.numero).map((c) => c.autor.id))) {
    const suyos = textos.filter((t) => t.id === id)
    if (suyos.length > 1) unido.salidas[id] = conTitulos(suyos)
  }
  unido.anterior = conTitulos(textos)
  return unido
}

type Paso = (estado: EstadoFlujo, config: LangGraphRunnableConfig) => Promise<Cambio>

/**
 * Prepara la función que une los nodos. `esperas` dice, para cada nodo Unir, en qué nodos puede haber un camino que todavía
 * va a llegar. Mientras haya alguno, Unir espera un paso más; los que tomaron otro rumbo no cuentan.
 * LangGraph no lo cubre solo: una arista de espera se bloquea si un camino no llega, y `defer` no distingue un Unir dentro de otro.
 * `rastro.ciclos` son los `paso_<id>` de Condición, Rutas o Aprobación que cierran un ciclo sin Evaluador; `maxVueltas` es el tope del flujo.
 */
const recorte = (t: string, max = 400) => (t.length > max ? `${t.slice(0, max)}…` : t)

type Rastro = { ciclos?: string[]; maxVueltas?: number; acciones?: Record<string, string> }

export const trazar = (esperas: Record<string, string[]>, rastro: Rastro = {}) =>
  (yo: string, nombre: string, hacer: Paso, salidas: Record<string, string[]>) =>
    async (estado: typeof Estado.State, config: LangGraphRunnableConfig): Promise<Command> => {
      const caminos: Record<string, { en: string; trae?: Camino } | null> = {}
      // LangGraph entrega a cada nodo su camino. Un nodo Unir recibe en cambio el estado común, donde están todos.
      let camino = estado as unknown as Camino
      if (Object.hasOwn(esperas, yo)) {
        const todos = Object.values(estado.caminos)
        if (todos.some((c) => esperas[yo]!.includes(c.en))) return new Command({ goto: yo })
        const llegan = todos.flatMap((c) => (c.en === yo ? [c.trae!] : [])).sort(porRama)
        for (const c of llegan) caminos[clave(c)] = null
        camino = unirCaminos(llegan)
      }
      const visitas = { ...(camino.visitas ?? {}) }
      // Por dónde va el flujo. Solo lo escucha el editor.
      const avisar = (estado: string, mas: object = {}) => config.writer?.({ tipo: 'nodo', id: yo, estado, ...mas })
      const accion = rastro.acciones?.[yo] ?? `Ejecuta «${nombre}»`
      if (rastro.ciclos?.includes(yo)) {
        const n = (visitas[yo] ?? 0) + 1
        const tope = rastro.maxVueltas ?? 15
        if (n > tope) {
          avisar('empieza', { accion, nombre })
          avisar('falla', { accion, nombre })
          throw new Error(`«${enLinea(nombre)}» dio ${tope} vueltas y se detuvo. El último resultado fue: ${acortar(enLinea((camino.anterior || '(vacío)').slice(0, 960)), 240)}`)
        }
        visitas[yo] = n
      }
      camino = { ...camino, visitas }
      avisar('empieza', { accion, nombre })
      const cambio = await hacer(camino, config).catch((error: unknown) => {
        avisar(isGraphInterrupt(error) ? 'espera' : 'falla', { accion, nombre })
        throw error
      })
      const resultado = recorte(String(cambio.salidas[yo] ?? cambio.anterior ?? ''))

      caminos[clave(camino)] = null
      if (!Object.keys(salidas).length) avisar('termina', { accion, nombre, resultado })
      if (!Object.keys(salidas).length) return new Command({ update: { caminos, resultados: { [yo]: { rama: camino.rama, titulo: nombre, texto: cambio.anterior ?? '' } } } })
      const destinos = salidas[cambio.ruta ?? 'salida']
      if (!destinos) throw new Error(`«${enLinea(nombre)}» eligió una salida que no existe.`)
      const paso = camino.paso + 1
      const cambiaTexto = cambio.anterior !== undefined && !(cambio.ruta && cambio.anterior === camino.anterior)
      const base: Camino = {
        ...camino, paso,
        anterior: cambio.anterior ?? camino.anterior,
        autor: cambiaTexto ? { id: yo, nombre } : camino.autor,
        salidas: { ...camino.salidas, ...cambio.salidas },
        vueltas: { ...camino.vueltas, ...cambio.vueltas },
        visitas,
        guardado: { ...camino.guardado, ...Object.fromEntries(Object.keys(cambio.salidas).map((id) => [id, paso])) },
      }
      const siguen = cambio.tareas
        ? cambio.tareas.map(({ trabajador, tarea }, i) => ({ en: destinos[trabajador]!, camino: { ...base, tarea, anterior: tarea, numero: i + 1 } }))
        : destinos.map((en) => ({ en, camino: base }))
      const goto = siguen.map(({ en, camino: c }, i) => {
        const trae = siguen.length > 1 ? { ...c, rama: [...c.rama, i] } : c
        const espera = Object.hasOwn(esperas, en)
        caminos[clave(trae)] = espera ? { en, trae } : { en }
        return espera ? en : new Send(en, trae)
      })
      avisar('termina', { salida: cambio.ruta ?? 'salida', hacia: [...new Set(siguen.map((s) => s.en))], accion, nombre, resultado })
      return new Command({ update: { caminos }, goto })
    }

/** Abre el primer camino. */
export const empezar = (inicio: string) => ({ entrada }: { entrada: string }) =>
  new Send(inicio, { entrada, anterior: '', tarea: '', salidas: {}, vueltas: {}, visitas: {}, rama: [0], paso: 0, guardado: {}, autor: { id: '', nombre: '' }, numero: 0 } satisfies Camino)

/** Lo que entregó cada Fin al que llegó el flujo, en el orden de sus caminos. */
export function resultados(estado: typeof Estado.State): (Texto & { id: string })[] {
  const todos = Object.entries(estado.resultados).map(([id, t]) => ({ id, ...t })).sort(porRama)
  if (!todos.length) throw new Error('El flujo terminó sin llegar a un Fin.')
  return todos
}
