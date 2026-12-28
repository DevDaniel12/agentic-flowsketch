// Una ejecución vista desde el editor: por dónde va, qué pregunta y qué entrega.
import { useEffect, useReducer, useRef } from 'react'
import type { Suceso } from '../server/ejecutar.ts'
import type { Flujo } from '../shared/flujo.ts'
import type { Entrega } from '../shared/salida.ts'
import { crearCodigo, ejecutarFlujo, mensajeDe, responderEjecucion, type Codigo } from './api.ts'
import { idConexion } from './estado.ts'

export type EstadoNodo = 'trabaja' | 'espera' | 'falla' | 'hecho'
export type Marcha = {
  nodos: Record<string, EstadoNodo>
  /** `pasa`: el contenido va por ella. `hecha`: ya pasó. */
  lineas: Record<string, 'pasa' | 'hecha'>
  /** Cuántas veces está trabajando cada nodo: un orquestador puede darle varias tareas a la vez. */
  activos: Record<string, number>
}
type Aprobacion = { id: string; titulo: string; detalle: string }
export type Ejecucion = {
  fase: 'preparando' | 'cambiados' | 'pregunta' | 'marcha' | 'lista' | 'error'
  marcha: Marcha
  /** El flujo tal como se preparó. */
  flujo?: Flujo
  proyecto?: Exclude<Codigo, { cambiados: string[] }>
  cambiados: string[]
  aprobaciones: Aprobacion[]
  avisos: string[]
  entregas: Entrega[]
  google?: string
  error?: { mensaje: string; google?: boolean; alPreparar?: boolean }
}

const QUIETA: Marcha = { nodos: {}, lineas: {}, activos: {} }
const NUEVA: Ejecucion = { fase: 'preparando', marcha: QUIETA, cambiados: [], aprobaciones: [], avisos: [], entregas: [] }

/** El dibujo después de un suceso de un nodo. */
export function avanzar(m: Marcha, s: Extract<Suceso, { tipo: 'nodo' }>): Marcha {
  const entran = Object.keys(m.lineas).filter((l) => m.lineas[l] === 'pasa' && l.endsWith(`-${s.id}`))
  if (s.estado === 'empieza') return { ...m, nodos: { ...m.nodos, [s.id]: 'trabaja' }, activos: { ...m.activos, [s.id]: (m.activos[s.id] ?? 0) + 1 } }
  const quedan = Math.max(0, (m.activos[s.id] ?? 1) - 1)
  const activos = { ...m.activos, [s.id]: quedan }
  if (s.estado !== 'termina') return { ...m, activos, nodos: { ...m.nodos, [s.id]: s.estado } }
  return {
    activos,
    nodos: { ...m.nodos, [s.id]: quedan ? 'trabaja' : 'hecho' },
    lineas: {
      ...m.lineas, ...(quedan ? {} : Object.fromEntries(entran.map((l) => [l, 'hecha' as const]))),
      ...Object.fromEntries((s.hacia ?? []).map((h) => [idConexion(s.id, s.salida as never, h), 'pasa' as const])),
    },
  }
}

type Paso = Suceso | { tipo: 'preparar' } | { tipo: 'preparado'; codigo: Codigo; flujo: Flujo } | { tipo: 'correr' } | { tipo: 'respondida'; id: string } | { tipo: 'usarComoEsta'; flujo: Flujo } | { tipo: 'falloAlPreparar'; mensaje: string } | { tipo: 'cerrar' } | { tipo: 'detenida' }

function seguir(e: Ejecucion | undefined, p: Paso): Ejecucion | undefined {
  if (p.tipo === 'cerrar') return undefined
  if (p.tipo === 'preparar') return NUEVA
  if (!e) return e
  switch (p.tipo) {
    case 'preparado': return 'cambiados' in p.codigo ? { ...e, fase: 'cambiados', cambiados: p.codigo.cambiados } : { ...e, fase: 'pregunta', proyecto: p.codigo, flujo: p.flujo }
    case 'usarComoEsta': return { ...e, fase: 'pregunta', flujo: p.flujo }
    case 'falloAlPreparar': return { ...e, fase: 'error', error: { mensaje: p.mensaje, alPreparar: true } }
    case 'correr': return { ...NUEVA, proyecto: e.proyecto, flujo: e.flujo, fase: 'marcha' }
    case 'detenida': return { ...e, fase: 'pregunta', marcha: QUIETA, aprobaciones: [], google: undefined }
    case 'abierta': return { ...e, google: undefined }
    case 'nodo': return { ...e, marcha: avanzar(e.marcha, p) }
    case 'aprobar': return { ...e, aprobaciones: [...e.aprobaciones, { id: p.id, titulo: p.titulo, detalle: p.detalle }] }
    case 'respondida': return { ...e, aprobaciones: e.aprobaciones.filter((a) => a.id !== p.id) }
    case 'aviso': return { ...e, avisos: [...e.avisos, p.texto].slice(-200) }
    case 'google': return { ...e, google: p.url }
    case 'fin': return { ...e, fase: 'lista', entregas: p.entregas, aprobaciones: [] }
    case 'error': return { ...e, fase: 'error', error: p, aprobaciones: [], google: undefined, marcha: { ...e.marcha, lineas: Object.fromEntries(Object.keys(e.marcha.lineas).map((l) => [l, 'hecha' as const])), nodos: Object.fromEntries(Object.entries(e.marcha.nodos).map(([id, n]) => [id, n === 'trabaja' || n === 'espera' ? 'falla' : n])) } }
  }
}

// Un nodo sin IA tarda milésimas: sin una pausa no se vería por dónde pasó.
const VISIBLE = 350
const dormir = (ms: number) => new Promise((listo) => setTimeout(listo, ms))

/** `actual` da el flujo que se ve, ya guardado, para que se ejecute siempre lo dibujado. */
export function useEjecucion(actual: () => Promise<Flujo>) {
  const [ejecucion, dar] = useReducer(seguir, undefined)
  const corte = useRef<AbortController>(undefined)
  const abierta = useRef('')
  const preparado = useRef<Flujo>(undefined)
  useEffect(() => () => corte.current?.abort(), [])

  const nuevo = () => {
    corte.current?.abort()
    return (corte.current = new AbortController()).signal
  }
  const preparar = async (confirmar = false): Promise<boolean> => {
    const senal = nuevo()
    dar({ tipo: 'preparar' })
    try {
      const f = await actual()
      const codigo = await crearCodigo(f, confirmar, senal)
      if (senal.aborted) return false
      preparado.current = f
      dar({ tipo: 'preparado', codigo, flujo: f })
      return !('cambiados' in codigo)
    } catch (e) {
      if (!senal.aborted) dar({ tipo: 'falloAlPreparar', mensaje: mensajeDe(e) })
      return false
    }
  }
  const correr = async (entrada: string, reconectar = false) => {
    // Si el dibujo cambió desde que se preparó, primero se vuelve a crear.
    if (await actual().catch(() => undefined) !== preparado.current && !await preparar()) return
    const senal = nuevo()
    dar({ tipo: 'correr' })
    const cola: Suceso[] = []
    let acabo = false
    let avisar = () => {}
    const desde: Record<string, number> = {}
    const mostrar = async () => {
      while (!senal.aborted) {
        const s = cola.shift()
        if (!s) {
          if (acabo) return
          await new Promise<void>((listo) => { avisar = listo })
          continue
        }
        const conPausa = cola.length < 20
        if (s.tipo === 'abierta') abierta.current = s.ejecucion
        if (s.tipo === 'nodo' && s.estado === 'empieza') desde[s.id] = Date.now()
        else if (s.tipo === 'nodo' && conPausa) await dormir(Math.max(0, VISIBLE - (Date.now() - (desde[s.id] ?? 0))))
        if (senal.aborted) return
        dar(s)
        if (s.tipo === 'nodo' && s.estado === 'termina' && conPausa) await dormir(VISIBLE)
      }
    }
    const viendo = mostrar()
    try {
      await ejecutarFlujo(preparado.current!, entrada, reconectar, senal, (s) => { cola.push(s); avisar() })
    } catch (e) {
      if (!senal.aborted) cola.push({ tipo: 'error', mensaje: mensajeDe(e) })
    }
    acabo = true
    avisar()
    await viendo
  }
  return {
    ejecucion, preparar, correr,
    usarComoEsta: async () => { preparado.current = await actual(); dar({ tipo: 'usarComoEsta', flujo: preparado.current }) },
    detener: () => { corte.current?.abort(); dar({ tipo: 'detenida' }) },
    cerrar: () => { corte.current?.abort(); dar({ tipo: 'cerrar' }) },
    responder: (id: string, aprobado: boolean) => {
      dar({ tipo: 'respondida', id })
      responderEjecucion(abierta.current, id, aprobado).catch((e) => dar({ tipo: 'error', mensaje: mensajeDe(e) }))
    },
  }
}
export type Control = ReturnType<typeof useEjecucion>
