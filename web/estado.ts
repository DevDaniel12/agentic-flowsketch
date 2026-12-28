// El estado del editor, en un solo sitio. Todo cambio del flujo pasa por `conFlujo`.
import type { Connection, Edge, EdgeChangeset, Node, NodeChangeset } from '@xyflow/react'
import { admiteVarias, configInicial, REFERENCIA, salidasDe, TIPOS, type Conexion, type Flujo, type Nodo, type Salida, type Tipo, type Valor } from '../shared/flujo.ts'

export type NodoVista = Node<Nodo, 'nodo'>
type Punto = { x: number; y: number }

export type Editor = {
  flujo: Flujo
  /** El flujo tal como se abrió o se guardó por última vez. Si no es el mismo objeto, hay cambios sin guardar. */
  guardado: Flujo
  enDisco: boolean
  /** Cambia cada vez que se abre un flujo o se redibuja entero, para que el lienzo empiece de cero. */
  apertura: number
  /** Ids de nodos y conexiones. No chocan: solo los de conexión llevan guion. */
  seleccion: string[]
  medidas: Record<string, { width: number; height: number }>
  arrastre: Record<string, Punto>
  /** Los nodos antes de empezar a cambiar un nombre, para corregir las referencias aunque se borre letra a letra. */
  renombre?: { id: string; nodos: Nodo[] }
}

export type Accion =
  | { tipo: 'abrir'; flujo: Flujo; enDisco: boolean }
  | { tipo: 'guardado'; flujo: Flujo }
  /** Cambia el dibujo entero, por la IA o al deshacer lo que hizo. Sigue siendo el mismo flujo. */
  | { tipo: 'redibujar'; flujo: Flujo }
  | { tipo: 'cambiar'; cambio: (f: Flujo) => Flujo; seleccion?: string[] }
  | { tipo: 'renombrar'; id: string; nombre: string }
  | { tipo: 'nodos'; cambios: NodeChangeset<NodoVista> }
  | { tipo: 'conexiones'; cambios: EdgeChangeset<Edge> }

/** Un nodo puede tener el id «constructor»: estos objetos no heredan nada. */
const sinPrototipo = <T,>(r?: Record<string, T>): Record<string, T> => Object.assign(Object.create(null), r)

export const abrir = (flujo: Flujo, enDisco: boolean, apertura = 0): Editor => ({ flujo, guardado: flujo, enDisco, apertura, seleccion: [], medidas: sinPrototipo(), arrastre: sinPrototipo() })
export const hayCambios = (e: Editor) => e.flujo !== e.guardado

function conFlujo(e: Editor, flujo: Flujo): Editor {
  if (flujo === e.flujo) return e
  const ids = new Set([...flujo.nodos, ...flujo.conexiones].map((x) => x.id))
  return { ...e, flujo, seleccion: e.seleccion.filter((id) => ids.has(id)), renombre: undefined }
}

const seleccionar = (seleccion: string[], cambios: { id: string; selected: boolean }[]) => {
  const s = new Set(seleccion)
  for (const c of cambios) if (c.selected) s.add(c.id); else s.delete(c.id)
  return [...s]
}

export function reducir(e: Editor, a: Accion): Editor {
  switch (a.tipo) {
    case 'abrir': return abrir(a.flujo, a.enDisco, e.apertura + 1)
    case 'guardado': return e.flujo.id === a.flujo.id ? { ...e, guardado: a.flujo, enDisco: true } : e
    case 'redibujar': return e.flujo.id === a.flujo.id ? { ...abrir(a.flujo, e.enDisco, e.apertura + 1), guardado: e.guardado } : e
    case 'cambiar': {
      const s = conFlujo(e, a.cambio(e.flujo))
      return a.seleccion ? { ...s, seleccion: a.seleccion } : s
    }
    case 'renombrar': {
      const renombre = e.renombre?.id === a.id ? e.renombre : { id: a.id, nodos: e.flujo.nodos }
      return { ...conFlujo(e, { ...e.flujo, nodos: renombrar(renombre.nodos, a.id, a.nombre) }), renombre }
    }
    case 'nodos': {
      const medidas = sinPrototipo(e.medidas)
      const arrastre = sinPrototipo(e.arrastre)
      const lugares = new Map<string, Punto>()
      for (const c of a.cambios.getByType('dimensions')) if (c.dimensions) medidas[c.id] = c.dimensions
      for (const c of a.cambios.getByType('position')) {
        if (c.dragging) { if (c.position) arrastre[c.id] = c.position; continue }
        const p = c.position ?? arrastre[c.id]
        delete arrastre[c.id]
        if (p) lugares.set(c.id, { x: Math.round(p.x), y: Math.round(p.y) })
      }
      const seleccion = seleccionar(e.seleccion, a.cambios.getByType('select'))
      return conFlujo({ ...e, medidas, arrastre, seleccion }, borrar(mover(e.flujo, lugares), a.cambios.getByType('remove').map((c) => c.id)))
    }
    case 'conexiones': return conFlujo({ ...e, seleccion: seleccionar(e.seleccion, a.cambios.getByType('select')) }, borrar(e.flujo, a.cambios.getByType('remove').map((c) => c.id)))
  }
}

const igual = (s: string) => s.trim().toLocaleLowerCase('es')

const RESERVADOS = ['entrada', 'anterior', 'tarea']

/** Por qué un nodo no puede llamarse así, o nada si puede. */
export function nombreMalo(nodos: Nodo[], id: string, nombre: string): string | undefined {
  if (!nombre.trim()) return 'Escribe un nombre.'
  if (/[{}\r\n]/.test(nombre) || RESERVADOS.includes(igual(nombre))) return 'Ese nombre no se puede usar.'
  if (nodos.some((n) => n.id !== id && igual(n.nombre) === igual(nombre))) return 'Otro nodo ya se llama así.'
}

function renombrar(nodos: Nodo[], id: string, nombre: string): Nodo[] {
  const actual = nodos.find((n) => n.id === id)?.nombre ?? ''
  // Si el nombre anterior era de varios nodos o reservado, no se sabe a quién apuntan las referencias: se dejan.
  const antes = nombreMalo(nodos, id, actual) ? '' : igual(actual)
  const cambiar = (t: Valor) => (typeof t === 'string' && antes && nombre.trim() ? t.replace(REFERENCIA, (todo, ref: string) => (igual(ref) === antes ? `{{${nombre.trim()}}}` : todo)) : t)
  return nodos.map((n) => ({
    ...n,
    nombre: n.id === id ? nombre : n.nombre,
    config: Object.fromEntries(Object.entries(n.config).map(([clave, v]) => [clave, TIPOS[n.tipo].campos.some((c) => c.clave === clave && c.plantilla) ? cambiar(v) : v])),
  }))
}

function mover(f: Flujo, lugares: Map<string, Punto>): Flujo {
  if (!f.nodos.some((n) => { const p = lugares.get(n.id); return p && (p.x !== n.x || p.y !== n.y) })) return f
  return { ...f, nodos: f.nodos.map((n) => ({ ...n, ...lugares.get(n.id) })) }
}

export function borrar(f: Flujo, ids: string[]): Flujo {
  if (!ids.length) return f
  const nodos = f.nodos.filter((n) => !ids.includes(n.id))
  const conexiones = f.conexiones.filter((c) => !ids.includes(c.id) && !ids.includes(c.desde) && !ids.includes(c.hasta))
  return nodos.length === f.nodos.length && conexiones.length === f.conexiones.length ? f : { ...f, nodos, conexiones }
}

/** Al quitar un camino de un nodo Rutas se van sus conexiones. */
export function configurar(f: Flujo, id: string, cambio: (n: Nodo) => Partial<Nodo>): Flujo {
  const nodos = f.nodos.map((n) => (n.id === id ? { ...n, ...cambio(n) } : n))
  const nodo = nodos.find((n) => n.id === id)
  return { ...f, nodos, conexiones: nodo ? f.conexiones.filter((c) => c.desde !== id || salidasDe(nodo).some(([s]) => s === c.salida)) : f.conexiones }
}

export function nodoNuevo(f: Flujo, tipo: Tipo, { x, y }: Punto): Nodo {
  const libre = (usados: string[], opcion: (i: number) => string) => { for (let i = 1; ; i++) if (!usados.includes(igual(opcion(i)))) return opcion(i) }
  // Muy lejos, sumar 30 no cambia el número y la búsqueda de sitio no terminaría.
  y = Math.min(1e9, Math.max(-1e9, y))
  while (f.nodos.some((n) => Math.abs(n.x - x) < 210 && Math.abs(n.y - y) < 110)) y += 30
  return {
    id: libre(f.nodos.map((n) => n.id), (i) => `${tipo}_${i}`),
    nombre: libre(f.nodos.map((n) => igual(n.nombre)), (i) => (i === 1 ? TIPOS[tipo].etiqueta : `${TIPOS[tipo].etiqueta} ${i}`)),
    tipo, x: Math.round(x), y: Math.round(y), config: configInicial(tipo), notas: '',
  }
}

export function puedeConectar(f: Flujo, c: Connection | Edge): boolean {
  const origen = f.nodos.find((n) => n.id === c.source)
  const destino = f.nodos.find((n) => n.id === c.target)
  return !!origen && !!destino && origen !== destino && TIPOS[destino.tipo].entrada && salidasDe(origen).some(([s]) => s === c.sourceHandle)
}

/** Si la salida admite una sola conexión, la nueva sustituye a la anterior. */
export function conectar(f: Flujo, c: Connection): Flujo {
  if (!puedeConectar(f, c)) return f
  const salida = c.sourceHandle as Salida
  const nueva: Conexion = { id: `${c.source}-${salida}-${c.target}`, desde: c.source, salida, hasta: c.target }
  if (f.conexiones.some((x) => x.id === nueva.id)) return f
  return { ...f, conexiones: [...f.conexiones.filter((x) => admiteVarias(salida) || x.desde !== c.source || x.salida !== salida), nueva] }
}
