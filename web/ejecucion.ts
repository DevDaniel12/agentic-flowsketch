// Una ejecución vista desde el editor: por dónde va, qué pregunta y qué entrega.
import { useEffect, useReducer, useRef } from 'react'
import type { Suceso } from '../server/ejecutar.ts'
import type { Flujo } from '../shared/flujo.ts'
import type { Entrega } from '../shared/salida.ts'
import { leerOrigen, separarOrigenes } from '../shared/origenes.ts'
import { borrarAvance, crearCodigo, ejecutarFlujo, mensajeDe, pedirAvance, responderEjecucion, type Avance, type Codigo } from './api.ts'
import { idConexion } from './estado.ts'

const pideDocumentos = (f: Flujo) => f.nodos.some((n) => n.tipo === 'documentos' && separarOrigenes(String(n.config.origen)).some((o) => {
  const r = leerOrigen(o)
  return typeof r !== 'string' && r.tipo === 'carpeta' && !r.absoluta
}))

export type EstadoNodo = 'trabaja' | 'espera' | 'falla' | 'hecho'
export type Marcha = {
  nodos: Record<string, EstadoNodo>
  /** `pasa`: el contenido va por ella. `hecha`: ya pasó. */
  lineas: Record<string, 'pasa' | 'hecha'>
  /** Cuántas veces está trabajando cada nodo: un orquestador puede darle varias tareas a la vez. */
  activos: Record<string, number>
}
type Aprobacion = { id: string; titulo: string; detalle: string }
export type RastroNodo = { id: string; nombre: string; accion: string; resultado?: string; estado: EstadoNodo }
export type Ejecucion = {
  fase: 'preparando' | 'cambiados' | 'pregunta' | 'marcha' | 'lista' | 'error'
  marcha: Marcha
  /** El flujo tal como se preparó. */
  flujo?: Flujo
  proyecto?: Exclude<Codigo, { cambiados: string[] }>
  cambiados: string[]
  aprobaciones: Aprobacion[]
  avisos: string[]
  rastros: RastroNodo[]
  entregas: Entrega[]
  /** Si hay una ejecución a medias, se puede seguir desde aquí. */
  reanudar?: { entrada: string; hechos: string[]; ultimo?: { id: string; nombre: string; resultado: string }; parado?: { id: string; nombre: string } }
  google?: string
  error?: { mensaje: string; google?: boolean; alPreparar?: boolean }
}

const QUIETA: Marcha = { nodos: {}, lineas: {}, activos: {} }
const NUEVA: Ejecucion = { fase: 'preparando', marcha: QUIETA, cambiados: [], aprobaciones: [], avisos: [], rastros: [], entregas: [] }

const anotarRastro = (rastros: RastroNodo[], s: Extract<Suceso, { tipo: 'nodo' }>, flujo?: Flujo): RastroNodo[] => {
  const nombre = s.nombre || flujo?.nodos.find((n) => n.id === s.id)?.nombre || s.id
  const accion = s.accion || `Ejecuta «${nombre}»`
  const estado: EstadoNodo = s.estado === 'empieza' ? 'trabaja' : s.estado === 'termina' ? 'hecho' : s.estado
  const actual: RastroNodo = { id: s.id, nombre, accion, estado, ...(s.estado === 'termina' && s.resultado !== undefined ? { resultado: s.resultado } : {}) }
  const i = rastros.findIndex((r) => r.id === s.id)
  if (i < 0) return [...rastros, actual]
  const previo = rastros[i]!
  const copia = rastros.slice()
  if (s.estado === 'empieza') copia[i] = { ...actual, resultado: previo.resultado, estado: previo.estado === 'falla' ? 'falla' : 'trabaja' }
  else if (s.estado === 'termina') copia[i] = { ...previo, ...actual, estado: previo.estado === 'falla' ? 'falla' : 'hecho', resultado: actual.resultado ?? previo.resultado }
  else copia[i] = { ...previo, ...actual, estado: s.estado === 'falla' || previo.estado === 'falla' ? 'falla' : actual.estado, resultado: actual.resultado ?? previo.resultado }
  return copia
}

const cerrarRastros = (rastros: RastroNodo[]): RastroNodo[] => rastros.map((r) => (r.estado === 'trabaja' || r.estado === 'espera' ? { ...r, estado: 'falla' } : r))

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

type Paso = Suceso | { tipo: 'preparar' } | { tipo: 'preparado'; codigo: Codigo; flujo: Flujo } | { tipo: 'pedir'; flujo: Flujo } | { tipo: 'correr'; entrada: string } | { tipo: 'respondida'; id: string } | { tipo: 'usarComoEsta'; flujo: Flujo } | { tipo: 'falloAlPreparar'; mensaje: string } | { tipo: 'cerrar' } | { tipo: 'detenida' } | { tipo: 'ofrecer'; flujo: Flujo; avance: Extract<Avance, { hay: true }> }

function seguir(e: Ejecucion | undefined, p: Paso): Ejecucion | undefined {
  if (p.tipo === 'cerrar') return undefined
  if (p.tipo === 'preparar') return { ...NUEVA, flujo: e?.flujo }
  if (p.tipo === 'pedir') return { ...NUEVA, fase: 'pregunta', flujo: p.flujo }
  if (p.tipo === 'ofrecer') return { ...NUEVA, fase: 'pregunta', flujo: p.flujo, reanudar: { entrada: p.avance.entrada, hechos: p.avance.hechos, ultimo: p.avance.ultimo, parado: p.avance.parado } }
  if (!e) return e
  switch (p.tipo) {
    case 'preparado': return 'cambiados' in p.codigo ? { ...e, fase: 'cambiados', cambiados: p.codigo.cambiados } : { ...e, fase: 'pregunta', proyecto: p.codigo, flujo: p.flujo }
    case 'usarComoEsta': return { ...e, fase: 'pregunta', flujo: p.flujo }
    case 'falloAlPreparar': return { ...e, fase: 'error', error: { mensaje: p.mensaje, alPreparar: true } }
    case 'correr': return { ...NUEVA, proyecto: e.proyecto, flujo: e.flujo, fase: 'marcha', reanudar: { entrada: p.entrada, hechos: [] } }
    case 'detenida': return { ...e, fase: 'error', error: { mensaje: 'Lo detuviste.' }, marcha: QUIETA, rastros: cerrarRastros(e.rastros), aprobaciones: [], google: undefined, reanudar: { entrada: e.reanudar?.entrada ?? '', hechos: Object.entries(e.marcha.nodos).filter(([, n]) => n === 'hecho').map(([id]) => id), ultimo: e.reanudar?.ultimo, parado: e.reanudar?.parado } }
    case 'abierta': return { ...e, google: undefined }
    case 'nodo': {
      const marcha = avanzar(e.marcha, p)
      let rastros = anotarRastro(e.rastros, p, e.flujo)
      if ((marcha.activos[p.id] ?? 0) > 0) rastros = rastros.map((r) => (r.id === p.id && r.estado !== 'falla' ? { ...r, estado: 'trabaja' } : r))
      const nombre = p.nombre || e.flujo?.nodos.find((n) => n.id === p.id)?.nombre || p.id
      const reanudar = e.reanudar && (p.estado === 'termina'
        ? { ...e.reanudar, ultimo: { id: p.id, nombre, resultado: p.resultado ?? '' }, parado: undefined }
        : { ...e.reanudar, parado: { id: p.id, nombre } })
      return { ...e, marcha, rastros, reanudar }
    }
    case 'aprobar': return { ...e, aprobaciones: [...e.aprobaciones, { id: p.id, titulo: p.titulo, detalle: p.detalle }] }
    case 'respondida': return { ...e, aprobaciones: e.aprobaciones.filter((a) => a.id !== p.id) }
    case 'aviso': return { ...e, avisos: [...e.avisos, p.texto].slice(-200) }
    case 'google': return { ...e, google: p.url }
    case 'fin': return { ...e, fase: 'lista', entregas: p.entregas, aprobaciones: [], reanudar: undefined }
    case 'error': return { ...e, fase: 'error', error: p, rastros: cerrarRastros(e.rastros), aprobaciones: [], google: undefined, reanudar: { entrada: e.reanudar?.entrada ?? '', hechos: Object.entries(e.marcha.nodos).filter(([, n]) => n === 'hecho').map(([id]) => id), ultimo: e.reanudar?.ultimo, parado: e.reanudar?.parado }, marcha: { ...e.marcha, lineas: Object.fromEntries(Object.keys(e.marcha.lineas).map((l) => [l, 'hecha' as const])), nodos: Object.fromEntries(Object.entries(e.marcha.nodos).map(([id, n]) => [id, n === 'trabaja' || n === 'espera' ? 'falla' : n])) } }
  }
}

// Un nodo sin IA tarda milésimas: sin una pausa no se vería por dónde pasó.
const VISIBLE = 350
const dormir = (ms: number) => new Promise((listo) => setTimeout(listo, ms))

/** `actual` da el flujo que se ve, ya guardado, para que se ejecute siempre lo dibujado. */
export function useEjecucion(actual: () => Promise<Flujo>, eleccion?: () => { proveedor: string; modelo: string }) {
  const [ejecucion, dar] = useReducer(seguir, undefined)
  const corte = useRef<AbortController>(undefined)
  const abierta = useRef('')
  const preparado = useRef<Flujo>(undefined)
  const ofrecido = useRef<Flujo>(undefined)
  useEffect(() => () => corte.current?.abort(), [])

  const nuevo = () => {
    corte.current?.abort()
    return (corte.current = new AbortController()).signal
  }
  const preparar = async (confirmar = false, reusar = false): Promise<boolean> => {
    const senal = nuevo()
    dar({ tipo: 'preparar' })
    try {
      const f = await actual()
      const codigo = await crearCodigo(f, confirmar, senal, { ...eleccion?.(), reusar })
      if (senal.aborted) return false
      preparado.current = f
      dar({ tipo: 'preparado', codigo, flujo: f })
      return !('cambiados' in codigo)
    } catch (e) {
      if (!senal.aborted) dar({ tipo: 'falloAlPreparar', mensaje: mensajeDe(e) })
      return false
    }
  }
  const correr = async (entrada: string, reconectar = false, continuar = false) => {
    // Si el dibujo cambió desde que se preparó, primero se vuelve a crear.
    let listo: Flujo | undefined
    try { listo = await actual() } catch (e) {
      dar({ tipo: 'falloAlPreparar', mensaje: mensajeDe(e) })
      return
    }
    let preparadoAhora = listo === preparado.current
    const reusar = continuar && !!ofrecido.current && JSON.stringify(listo) === JSON.stringify(ofrecido.current)
    if (!preparadoAhora && !await preparar(false, reusar)) return
    // Si se editó mientras se creaba el código, se vuelve a crear con lo que se ve.
    try { listo = await actual() } catch (e) {
      dar({ tipo: 'falloAlPreparar', mensaje: mensajeDe(e) })
      return
    }
    if (listo !== preparado.current) {
      if (!await preparar()) return
      preparadoAhora = false
    }
    if (!preparado.current) return
    // Las carpetas del proyecto se llenan después de crear el código y antes de correr.
    if (!continuar && !preparadoAhora && pideDocumentos(preparado.current)) return
    const senal = nuevo()
    dar({ tipo: 'correr', entrada })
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
      await ejecutarFlujo(preparado.current!, entrada, reconectar, senal, (s) => { cola.push(s); avisar() }, continuar)
    } catch (e) {
      if (!senal.aborted) cola.push({ tipo: 'error', mensaje: mensajeDe(e) })
    }
    acabo = true
    avisar()
    await viendo
  }
  return {
    ejecucion, preparar, correr,
    pedir: (flujo: Flujo) => { corte.current?.abort(); preparado.current = undefined; dar({ tipo: 'pedir', flujo }) },
    ofrecer: async (flujo: Flujo) => {
      const avance = await pedirAvance(flujo).catch(() => ({ hay: false as const }))
      if (avance.hay) { ofrecido.current = flujo; dar({ tipo: 'ofrecer', flujo, avance }) }
      return avance.hay
    },
    olvidar: async (flujo: Flujo) => { await borrarAvance(flujo).catch(() => {}); dar({ tipo: 'pedir', flujo }) },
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
