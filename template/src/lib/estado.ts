import { Annotation } from '@langchain/langgraph'

/** Lo que el flujo recuerda mientras avanza. */
export const Estado = Annotation.Root({
  entrada: Annotation<string>,
  /** El último contenido producido. Las condiciones y las aprobaciones no lo cambian. */
  anterior: Annotation<string>,
  /** El resultado de cada nodo, por su id. */
  salidas: Annotation<Record<string, string>>({ reducer: (a, b) => ({ ...a, ...b }), default: () => ({}) }),
  /** El camino elegido por la última condición o aprobación. */
  ruta: Annotation<'si' | 'no'>,
})
export type EstadoFlujo = typeof Estado.State

/** Sustituye {{entrada}}, {{anterior}} y {{id_de_nodo}} por sus valores, en una sola pasada. */
export function rellenar(plantilla: string, estado: EstadoFlujo): string {
  return plantilla.replace(/\{\{(\w+)\}\}/g, (_, clave: string) =>
    clave === 'entrada' ? estado.entrada : clave === 'anterior' ? (estado.anterior ?? '') : (estado.salidas[clave] ?? ''),
  )
}

export const contenido = (id: string, texto: string) => ({ anterior: texto, salidas: { [id]: texto } })
export const decision = (id: string, cumple: boolean) => ({ ruta: cumple ? ('si' as const) : ('no' as const), salidas: { [id]: cumple ? 'sí' : 'no' } })
