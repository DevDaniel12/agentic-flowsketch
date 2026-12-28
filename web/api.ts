// Las llamadas a la API local. Todo fallo llega como un Error con un mensaje para el usuario.
import type { Flujo } from '../shared/flujo.ts'

export type Guardado = { archivo: string; nombre: string }
export type Codigo = { carpeta: string; respaldo?: string; resumen: string; codigo: string } | { cambiados: string[] }

async function llamar<T>(ruta: string, cuerpo?: unknown, senal?: AbortSignal): Promise<T> {
  let r: Response
  try {
    r = await fetch(ruta, { signal: senal, ...(cuerpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) } : {}) })
  } catch (error) {
    if (senal?.aborted) throw error
    throw new Error('No hay conexión con FlowSketch. Comprueba que sigue abierto en la terminal; si no, ejecuta «npm start» otra vez.')
  }
  const dato = await r.json().catch(() => null)
  if (!r.ok || !dato) throw new Error(dato?.error ?? 'FlowSketch no pudo responder. El detalle está en la terminal.')
  return dato as T
}

export const pedirEstado = () => llamar<{ ia: string | null }>('/api/estado')
export const listarFlujos = () => llamar<Guardado[]>('/api/flujos')
export const abrirFlujo = (archivo: string) => llamar<Flujo>(`/api/flujos/${archivo}`)
export const guardarFlujo = (flujo: Flujo) => llamar<{ archivo: string }>('/api/flujos', { flujo })
export const crearCodigo = (flujo: Flujo, confirmar: boolean, senal: AbortSignal) => llamar<Codigo>('/api/codigo', { flujo, confirmar }, senal)
export const dibujarFlujo = (flujo: Flujo, peticion: string, senal: AbortSignal) => llamar<{ flujo: Flujo; explicacion: string }>('/api/dibujar', { flujo, peticion }, senal)
export const mensajeDe = (error: unknown) => (error instanceof Error ? error.message : String(error))
