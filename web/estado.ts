// El estado del editor, en un solo sitio. Todo cambio del flujo pasa por `conFlujo`.
import type { Connection, Edge, EdgeChangeset, Node, NodeChangeset } from '@xyflow/react'
import { admiteVarias, configInicial, usaIA, MAX_RUTAS, REFERENCIA, revisarFlujo, salidasDe, TIPOS, type Conexion, type Config, type Flujo, type Lado, type Nodo, type Problema, type Salida, type Tipo, type Valor } from '../shared/flujo.ts'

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
  /** Por qué no se pudo hacer la última conexión. */
  aviso?: string
  /** Lo que había antes de cada cambio, y lo que se deshizo. El último cambio está al final. */
  pasado: Flujo[]
  futuro: Flujo[]
  /** De qué va el último cambio. El siguiente del mismo grupo se deshace junto con él: así un texto no se deshace letra a letra. */
  grupo?: string
  /** El nodo al que hay que llevar la vista. Es un objeto nuevo cada vez que se pide. */
  mirar?: { id: string }
}

export type Accion =
  | { tipo: 'abrir'; flujo: Flujo; enDisco: boolean }
  | { tipo: 'guardado'; flujo: Flujo }
  /** Cambia el dibujo entero, por la IA o al deshacer lo que hizo. Sigue siendo el mismo flujo. */
  | { tipo: 'redibujar'; flujo: Flujo }
  | { tipo: 'cambiar'; cambio: (f: Flujo) => Flujo; seleccion?: string[]; grupo?: string }
  | { tipo: 'deshacer' }
  | { tipo: 'rehacer' }
  /** Elige un nodo y lo pone a la vista. */
  | { tipo: 'ir'; id: string }
  | { tipo: 'renombrar'; id: string; nombre: string }
  /** Con `id`, mueve un extremo de esa conexión. Sin él, crea una. */
  | { tipo: 'conectar'; conexion: Connection; id?: string }
  | { tipo: 'cerrarAviso' }
  | { tipo: 'nodos'; cambios: NodeChangeset<NodoVista> }
  | { tipo: 'conexiones'; cambios: EdgeChangeset<Edge> }

/** Un nodo puede tener el id «constructor»: estos objetos no heredan nada. */
const sinPrototipo = <T,>(r?: Record<string, T>): Record<string, T> => Object.assign(Object.create(null), r)

export const abrir = (flujo: Flujo, enDisco: boolean, apertura = 0): Editor => ({ flujo, guardado: flujo, enDisco, apertura, seleccion: [], medidas: sinPrototipo(), arrastre: sinPrototipo(), pasado: [], futuro: [] })
export const hayCambios = (e: Editor) => e.flujo !== e.guardado

const MAX_PASADO = 100
const recordar = (e: Editor) => [...e.pasado, e.flujo].slice(-MAX_PASADO)

function conFlujo(e: Editor, flujo: Flujo, grupo?: string): Editor {
  if (flujo === e.flujo) return e
  const junto = grupo !== undefined && grupo === e.grupo
  return { ...poner(e, flujo), pasado: junto ? e.pasado : recordar(e), futuro: [], grupo }
}

function poner(e: Editor, flujo: Flujo): Editor {
  const ids = new Set([...flujo.nodos, ...flujo.conexiones].map((x) => x.id))
  return { ...e, flujo, seleccion: e.seleccion.filter((id) => ids.has(id)), renombre: undefined, aviso: undefined, grupo: undefined }
}

const seleccionar = (seleccion: string[], cambios: { id: string; selected: boolean }[]) => {
  const s = new Set(seleccion)
  for (const c of cambios) if (c.selected) s.add(c.id); else s.delete(c.id)
  return [...s]
}

export function reducir(e: Editor, a: Accion): Editor {
  switch (a.tipo) {
    case 'abrir': return abrir(a.flujo, a.enDisco, e.apertura + 1)
    case 'guardado': return e.flujo.id === a.flujo.id ? { ...e, guardado: a.flujo, enDisco: true, grupo: undefined } : e
    case 'redibujar': return e.flujo.id === a.flujo.id ? { ...abrir(a.flujo, e.enDisco, e.apertura + 1), guardado: e.guardado, pasado: recordar(e) } : e
    case 'cambiar': {
      const s = conFlujo(e, a.cambio(e.flujo), a.grupo)
      return a.seleccion ? { ...s, seleccion: a.seleccion } : s
    }
    case 'deshacer':
    case 'rehacer': {
      const [de, hacia] = a.tipo === 'deshacer' ? (['pasado', 'futuro'] as const) : (['futuro', 'pasado'] as const)
      const flujo = e[de].at(-1)
      // A mitad de un arrastre, el nodo volvería a moverse al soltarlo.
      if (!flujo || Object.keys(e.arrastre).length) return e
      return { ...poner(e, flujo), [de]: e[de].slice(0, -1), [hacia]: [...e[hacia], e.flujo] }
    }
    case 'ir': return e.flujo.nodos.some((n) => n.id === a.id) ? { ...e, seleccion: [a.id], mirar: { id: a.id }, grupo: undefined } : e
    case 'renombrar': {
      if (e.flujo.nodos.find((n) => n.id === a.id)?.nombre === a.nombre) return e
      const renombre = e.renombre?.id === a.id ? e.renombre : { id: a.id, nodos: e.flujo.nodos }
      return { ...conFlujo(e, { ...e.flujo, nodos: renombrar(renombre.nodos, a.id, a.nombre) }, `nombre ${a.id}`), renombre }
    }
    case 'conectar': {
      const flujo = a.id ? reconectar(e.flujo, a.id, a.conexion) : conectar(e.flujo, a.conexion)
      if (typeof flujo === 'string') return { ...e, aviso: flujo }
      // Una conexión que cambia de extremo cambia de id, pero sigue elegida.
      const nuevo = flujo.conexiones[e.flujo.conexiones.findIndex((c) => c.id === a.id)]?.id
      return conFlujo({ ...e, aviso: undefined, seleccion: e.seleccion.map((id) => (id === a.id ? nuevo ?? id : id)) }, flujo)
    }
    case 'cerrarAviso': return { ...e, aviso: undefined }
    case 'nodos': {
      const medidas = sinPrototipo(e.medidas)
      const arrastre = sinPrototipo(e.arrastre)
      const lugares = new Map<string, Punto>()
      const arrastrados = Object.keys(e.arrastre).length > 0
      for (const c of a.cambios.getByType('dimensions')) if (c.dimensions) medidas[c.id] = c.dimensions
      for (const c of a.cambios.getByType('position')) {
        if (c.dragging) { if (c.position) arrastre[c.id] = c.position; continue }
        const p = c.position ?? arrastre[c.id]
        delete arrastre[c.id]
        if (p) lugares.set(c.id, { x: Math.round(p.x), y: Math.round(p.y) })
      }
      const elegidos = a.cambios.getByType('select')
      const seleccion = seleccionar(e.seleccion, elegidos)
      const borrados = a.cambios.getByType('remove').map((c) => c.id)
      // Varias pulsaciones seguidas de las flechas son un solo movimiento.
      const grupo = arrastrados || borrados.length || !lugares.size ? undefined : `mover ${[...lugares.keys()].join(' ')}`
      return conFlujo({ ...e, medidas, arrastre, seleccion, grupo: elegidos.length ? undefined : e.grupo }, borrar(mover(e.flujo, lugares), borrados), grupo)
    }
    case 'conexiones': return conFlujo({ ...e, grupo: undefined, seleccion: seleccionar(e.seleccion, a.cambios.getByType('select')) }, borrar(e.flujo, a.cambios.getByType('remove').map((c) => c.id)))
  }
}

/** Lo que falta para crear el código, y en qué nodo. */
export const problemasDe = (f: Flujo): Problema[] => [...revisarFlujo(f), ...f.nodos.filter((n) => n.notas.trim())
  .map((n) => ({ nodo: n.id, mensaje: `«${n.nombre}» tiene «Instrucciones para la IA», que todavía no funcionan. Bórralas.` }))]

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
    tipo, x: Math.round(x), y: Math.round(y), config: conModelo(configInicial(tipo), modeloComun(f)), notas: '',
  }
}

export const idConexion = (desde: string, salida: Salida, hasta: string) => `${desde}-${salida}-${hasta}`
const conId = (c: Omit<Conexion, 'id'>): Conexion => ({ ...c, id: idConexion(c.desde, c.salida, c.hasta) })
const cambiarUna = (f: Flujo, id: string, nueva: Conexion): Flujo => ({ ...f, conexiones: f.conexiones.map((c) => (c.id === id ? nueva : c)) })

export function puedeConectar(f: Flujo, c: Connection | Edge): boolean {
  const origen = f.nodos.find((n) => n.id === c.source)
  const destino = f.nodos.find((n) => n.id === c.target)
  return !!origen && !!destino && origen !== destino && TIPOS[destino.tipo].entrada && origen.tipo !== 'fin'
}

/** Las salidas de un nodo que admiten otra conexión. `salvo` es una conexión que no cuenta. */
export const salidasLibres = (f: Flujo, n: Nodo, salvo?: string) =>
  salidasDe(n).filter(([s]) => admiteVarias(s) || !f.conexiones.some((c) => c.desde === n.id && c.salida === s && c.id !== salvo))

const sinSalidas = (n: Nodo) => `Todas las salidas de «${n.nombre}» ya están conectadas${n.tipo === 'rutas' ? '. Añade otro camino' : ''}. Para cambiar una, elige su línea y arrastra el extremo a otro nodo.`

/** Añade una conexión. Repetir una que ya existe solo cambia sus lados. */
export function unir(f: Flujo, c: Omit<Conexion, 'id'>): Flujo {
  const nueva = conId(c)
  return f.conexiones.some((x) => x.id === nueva.id) ? cambiarUna(f, nueva.id, nueva) : { ...f, conexiones: [...f.conexiones, nueva] }
}

/** Usa la primera salida libre. Si no se puede conectar, devuelve el motivo. */
function conectar(f: Flujo, c: Connection): Flujo | string {
  if (!puedeConectar(f, c)) return f
  const origen = f.nodos.find((n) => n.id === c.source)!
  const salida = salidasLibres(f, origen)[0]?.[0]
  return salida ? unir(f, { desde: c.source, salida, hasta: c.target, ...lados(c) }) : sinSalidas(origen)
}

const lados = (c: Connection) => ({ ...(c.sourceHandle && { ladoDesde: c.sourceHandle as Lado }), ...(c.targetHandle && { ladoHasta: c.targetHandle as Lado }) })

/** Lleva un extremo de una conexión a otro lado o a otro nodo. Conserva su salida si el origen no cambia. */
function reconectar(f: Flujo, id: string, c: Connection): Flujo | string {
  const antes = f.conexiones.find((x) => x.id === id)
  if (!antes || !puedeConectar(f, c)) return f
  const origen = f.nodos.find((n) => n.id === c.source)!
  const salida = origen.id === antes.desde ? antes.salida : salidasLibres(f, origen, id)[0]?.[0]
  if (!salida) return sinSalidas(origen)
  const nueva = conId({ desde: c.source, salida, hasta: c.target, ...lados(c) })
  if (nueva.id !== id && f.conexiones.some((x) => x.id === nueva.id)) return 'Esos dos nodos ya están conectados.'
  return cambiarUna(f, id, nueva)
}

/** Cambia la salida de una conexión. Si otra la ocupa, se intercambian. */
export function cambiarSalida(f: Flujo, id: string, salida: Salida): Flujo {
  const actual = f.conexiones.find((c) => c.id === id)!
  return { ...f, conexiones: f.conexiones.map((c) => {
    if (c.id === id) return conId({ ...c, salida })
    return c.desde === actual.desde && c.salida === salida ? conId({ ...c, salida: actual.salida }) : c
  }) }
}

export function ponerCampo(f: Flujo, id: string, clave: string, valor: Valor): Flujo {
  return configurar(f, id, (n) => {
    const config = { ...n.config, [clave]: valor }
    // El modelo de un proveedor no existe en otro.
    if (clave === 'proveedor') {
      const defecto = configInicial(n.tipo)
      if (valor === 'cursor') config.modeloCursor = 'grok-4.7-high'
      else if (valor === 'antigravity') config.modeloAgy = 'gemini-helium-high'
      else if (valor === 'claude-code') config.modeloClaude = 'cuenta'
      else if (valor === 'anthropic') config.modelo = defecto.modelo!
      else config.modelo = ''
    }
    // Una condición que pasa a usar IA empieza con el modelo de los demás nodos.
    if (clave === 'regla' && valor === 'ia' && n.config.regla !== 'ia') return { config: conModelo(config, modeloComun(f)) }
    return { config }
  })
}

const DE_MODELO = ['proveedor', 'modelo', 'modeloClaude', 'modeloCursor', 'modeloAgy'] as const
type Modelo = Record<(typeof DE_MODELO)[number], Valor>
/** Lo que comparten todos los nodos con IA. Falta lo que no es igual en todos. */
export function modeloComun(f: Flujo): Partial<Modelo> {
  const [uno, ...resto] = f.nodos.filter(usaIA)
  return uno ? Object.fromEntries(DE_MODELO.filter((k) => resto.every((n) => n.config[k] === uno.config[k])).map((k) => [k, uno.config[k]!])) : {}
}
/** Un modelo solo vale con su proveedor: si los nodos usan varios, no se hereda nada. */
const conModelo = (config: Config, comun: Partial<Modelo>): Config => ('proveedor' in config && DE_MODELO.every((k) => comun[k] !== undefined) ? { ...config, ...comun } : config)

/** Cambia el proveedor o el modelo de todos los nodos con IA. */
export const usarEnTodos = (f: Flujo, clave: keyof Modelo, valor: Valor): Flujo =>
  f.nodos.filter((n) => usaIA(n) && n.config[clave] !== valor).reduce((g, n) => ponerCampo(g, n.id, clave, valor), f)
export const usarProveedor = (f: Flujo, proveedor: string): Flujo => usarEnTodos(f, 'proveedor', proveedor)

/** Los nodos que añadió la IA usan el modelo que la persona eligió para todos, salvo que les haya puesto otro. */
export function heredarModelo(antes: Flujo, despues: Flujo): Flujo {
  const comun = modeloComun(antes)
  return { ...despues, nodos: despues.nodos.map((n) => {
    const inicial = configInicial(n.tipo)
    return antes.nodos.some((x) => x.id === n.id) || DE_MODELO.some((k) => n.config[k] !== inicial[k]) ? n : { ...n, config: conModelo(n.config, comun) }
  }) }
}

/** Una línea de una lista y la posición que tenía, si ya estaba. */
export type Elemento = { texto: string; antes?: number }

/** Cambia una lista. En Rutas las salidas van por posición, así que las conexiones siguen a su camino o se borran con él. */
export function ponerLista(f: Flujo, id: string, clave: string, elementos: Elemento[]): Flujo {
  const s = ponerCampo(f, id, clave, elementos.map((x) => x.texto).join('\n'))
  if (f.nodos.find((n) => n.id === id)?.tipo !== 'rutas') return s
  // Se parte de las conexiones de antes: `configurar` quita las que pierden su número, y aquí todavía pueden cambiarlo.
  return { ...s, conexiones: f.conexiones.flatMap((c) => {
    if (c.desde !== id) return [c]
    const i = elementos.slice(0, MAX_RUTAS).findIndex((x) => `ruta_${(x.antes ?? -1) + 1}` === c.salida)
    return i < 0 ? [] : [conId({ ...c, salida: `ruta_${i + 1}` })]
  }) }
}
