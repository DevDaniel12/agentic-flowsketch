import { interrupt } from '@langchain/langgraph'

export type Peticion = { titulo: string; detalle: string }

/** Detiene el flujo hasta que una persona decide. Solo un `true` explícito cuenta como aprobación. */
export function pedirAprobacion(titulo: string, detalle: string): boolean {
  const respuesta = interrupt<Peticion, { aprobado?: unknown } | null>({ titulo, detalle })
  return respuesta?.aprobado === true
}

export const RECHAZADO = 'La persona rechazó esta acción. No la repitas ni busques otra forma de hacerla.'
