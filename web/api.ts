// Las llamadas a la API local. Todo fallo llega como un Error con un mensaje para el usuario.
import type { Documentos, Suceso } from '../server/ejecutar.ts'
import type { Flujo } from '../shared/flujo.ts'

export type Guardado = { archivo: string; nombre: string }
export type Codigo = { carpeta: string; respaldo?: string; resumen: string; codigo: string } | { cambiados: string[] }

async function pedir(ruta: string, cuerpo?: unknown, senal?: AbortSignal): Promise<Response> {
  try {
    return await fetch(ruta, { signal: senal, ...(cuerpo ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) } : {}) })
  } catch (error) {
    if (senal?.aborted) throw error
    throw new Error('No hay conexión con FlowSketch. Comprueba que sigue abierto en la terminal; si no, ejecuta «npm start» otra vez.')
  }
}

async function llamar<T>(ruta: string, cuerpo?: unknown, senal?: AbortSignal): Promise<T> {
  const r = await pedir(ruta, cuerpo, senal)
  const dato = await r.json().catch(() => null)
  if (!r.ok || !dato) throw new Error(dato?.error ?? 'FlowSketch no pudo responder. El detalle está en la terminal.')
  return dato as T
}

export const pedirEstado = () => llamar<{ ia: string | null }>('/api/estado')
export const listarFlujos = () => llamar<Guardado[]>('/api/flujos')
export const abrirFlujo = (archivo: string) => llamar<Flujo>(`/api/flujos/${archivo}`)
export const guardarFlujo = (flujo: Flujo) => llamar<{ archivo: string; carpeta?: string }>('/api/flujos', { flujo })
export const elegirCarpeta = (titulo: string, ruta?: string, crear = false) => llamar<{ carpeta: string | null }>('/api/carpeta', { titulo, ruta, crear })
export const abrirCarpeta = (carpeta?: string) => llamar<Flujo | { carpeta: null }>('/api/abrir-carpeta', carpeta ? { carpeta } : {})
export const leerCarpetaAgente = (carpeta?: string) => llamar<{ carpeta: string | null; texto?: string }>('/api/agente', carpeta ? { carpeta } : {})
export const crearCodigo = (flujo: Flujo, confirmar: boolean, senal: AbortSignal, extra: { proveedor?: string; modelo?: string; reusar?: boolean } = {}) =>
  llamar<Codigo>('/api/codigo', { flujo, confirmar, ...extra }, senal)
export const dibujarFlujo = (flujo: Flujo, peticion: string, senal: AbortSignal, eleccion?: { proveedor: string; modelo: string }) => llamar<{ flujo: Flujo; explicacion: string }>('/api/dibujar', { flujo, peticion, ...eleccion }, senal)
export const listarDocumentos = (flujo: Flujo) => llamar<Documentos>('/api/documentos', { flujo })
export const guardarDocumento = (flujo: Flujo, carpeta: string, nombre: string, datos: string) => llamar<Documentos>('/api/documentos', { flujo, carpeta, nombre, datos })
export const responderEjecucion = (ejecucion: string, id: string, aprobado: boolean) => llamar<object>('/api/responder', { ejecucion, id, aprobado })
export type Avance = { hay: true; entrada: string; hilo: string; hechos: string[]; ultimo?: { id: string; nombre: string; resultado: string }; parado?: { id: string; nombre: string } } | { hay: false }
export const pedirAvance = (flujo: Flujo) => llamar<Avance>('/api/avance', { flujo })
export const borrarAvance = (flujo: Flujo) => llamar<object>('/api/avance-borrar', { flujo })

/** Ejecuta el flujo y entrega cada suceso en cuanto llega. */
export async function ejecutarFlujo(flujo: Flujo, entrada: string, reconectar: boolean, senal: AbortSignal, alLlegar: (s: Suceso) => void, continuar = false): Promise<void> {
  const r = await pedir('/api/ejecutar', { flujo, entrada, reconectar, continuar }, senal)
  if (!r.ok || !r.body) throw new Error((await r.json().catch(() => null))?.error ?? 'FlowSketch no pudo responder. El detalle está en la terminal.')
  let resto = ''
  let acabo = false
  const lector = r.body.pipeThrough(new TextDecoderStream()).getReader()
  for (;;) {
    const { done, value } = await lector.read().catch((e) => { senal.throwIfAborted(); console.error(e); return { done: true, value: '' } })
    if (done) break
    const lineas = (resto + value).split('\n')
    resto = lineas.pop()!
    for (const l of lineas) {
      const s = JSON.parse(l) as Suceso
      acabo ||= s.tipo === 'fin' || s.tipo === 'error'
      alLlegar(s)
    }
  }
  if (!acabo) throw new Error('Se perdió la conexión con FlowSketch. Comprueba que sigue abierto en la terminal.')
}

export const mensajeDe = (error: unknown) => (error instanceof Error ? error.message : String(error))
