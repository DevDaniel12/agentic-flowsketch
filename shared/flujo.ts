// El modelo de un flujo. Lo comparten el editor y el servidor.

export type Tipo = 'inicio' | 'prompt' | 'modelo' | 'documentos' | 'herramienta' | 'condicion' | 'aprobacion' | 'fin'
export type Salida = 'salida' | 'si' | 'no'
export type Valor = string | number
export type Config = Record<string, Valor>
export type Nodo = { id: string; tipo: Tipo; nombre: string; x: number; y: number; config: Config; notas: string }
export type Conexion = { id: string; desde: string; salida: Salida; hasta: string }
export type Flujo = { version: 1; id: string; nombre: string; langsmith: boolean; nodos: Nodo[]; conexiones: Conexion[] }
export type Problema = { nodo?: string; mensaje: string }

export type Campo = {
  clave: string
  etiqueta: string
  tipo: 'texto' | 'parrafo' | 'numero' | 'opcion'
  defecto: Valor
  opciones?: [valor: string, etiqueta: string][]
  ayuda?: string
  plantilla?: boolean
  opcional?: boolean
  min?: number
  max?: number
  visible?: (config: Config) => boolean
}
export type Definicion = {
  etiqueta: string
  resumen: string
  entrada: boolean
  salidas: [Salida, string][]
  admiteNotas: boolean
  campos: Campo[]
}

const usaModelo = (visible?: Campo['visible']): Campo[] => [
  {
    clave: 'proveedor', etiqueta: 'Proveedor', tipo: 'opcion', defecto: 'anthropic', visible,
    opciones: [['anthropic', 'Anthropic'], ['openai', 'OpenAI'], ['google', 'Google']],
  },
  {
    clave: 'modelo', etiqueta: 'Modelo', tipo: 'texto', defecto: 'claude-opus-5-6', visible,
    ayuda: 'El identificador exacto que usa tu proveedor.',
  },
]
const servicioEs = (...s: string[]) => (c: Config) => s.includes(String(c.servicio))

export const TIPOS: Record<Tipo, Definicion> = {
  inicio: {
    etiqueta: 'Inicio', resumen: 'Recibe el texto con el que empieza el flujo', entrada: false,
    salidas: [['salida', '']], admiteNotas: false,
    campos: [{ clave: 'pregunta', etiqueta: 'Qué se le pide a la persona', tipo: 'texto', defecto: '¿Qué necesitas?' }],
  },
  prompt: {
    etiqueta: 'Prompt', resumen: 'Prepara un texto con datos de otros nodos', entrada: true,
    salidas: [['salida', '']], admiteNotas: true,
    campos: [{ clave: 'texto', etiqueta: 'Texto', tipo: 'parrafo', defecto: '{{entrada}}', plantilla: true }],
  },
  modelo: {
    etiqueta: 'Modelo', resumen: 'Pide una respuesta a un modelo de lenguaje', entrada: true,
    salidas: [['salida', '']], admiteNotas: true,
    campos: [
      ...usaModelo(),
      { clave: 'sistema', etiqueta: 'Cómo debe comportarse', tipo: 'parrafo', defecto: '', plantilla: true, opcional: true },
      { clave: 'mensaje', etiqueta: 'Mensaje', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true },
    ],
  },
  documentos: {
    etiqueta: 'Documentos', resumen: 'Busca en PDF, Markdown y texto de una carpeta', entrada: true,
    salidas: [['salida', '']], admiteNotas: true,
    campos: [
      { clave: 'carpeta', etiqueta: 'Carpeta', tipo: 'texto', defecto: 'documentos', ayuda: 'Dentro del proyecto creado.' },
      { clave: 'consulta', etiqueta: 'Qué buscar', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true },
      { clave: 'maximo', etiqueta: 'Fragmentos', tipo: 'numero', defecto: 5, min: 1, max: 20 },
    ],
  },
  herramienta: {
    etiqueta: 'Herramienta', resumen: 'Usa Gmail, Google Drive o el navegador', entrada: true,
    salidas: [['salida', '']], admiteNotas: true,
    campos: [
      {
        clave: 'servicio', etiqueta: 'Servicio', tipo: 'opcion', defecto: 'gmail',
        opciones: [['gmail', 'Gmail'], ['drive', 'Google Drive'], ['web', 'Páginas web']],
      },
      {
        clave: 'permiso', etiqueta: 'Qué puede hacer', tipo: 'opcion', defecto: 'leer', visible: servicioEs('gmail', 'drive'),
        opciones: [['leer', 'Solo leer'], ['crear', 'Leer y crear borradores o archivos'], ['todo', 'También enviar, modificar y borrar']],
        ayuda: 'Enviar, modificar y borrar siempre piden tu aprobación al ejecutar.',
      },
      {
        clave: 'permisoWeb', etiqueta: 'Qué puede hacer', tipo: 'opcion', defecto: 'leer', visible: servicioEs('web'),
        opciones: [['leer', 'Abrir y leer páginas'], ['todo', 'También pulsar y escribir']],
        ayuda: 'Pulsar y escribir siempre piden tu aprobación al ejecutar.',
      },
      { clave: 'instruccion', etiqueta: 'Qué debe hacer', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true },
      ...usaModelo(),
    ],
  },
  condicion: {
    etiqueta: 'Condición', resumen: 'Elige un camino según el contenido', entrada: true,
    salidas: [['si', 'Sí'], ['no', 'No']], admiteNotas: true,
    campos: [
      { clave: 'texto', etiqueta: 'Texto que se revisa', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true },
      {
        clave: 'regla', etiqueta: 'Regla', tipo: 'opcion', defecto: 'contiene',
        opciones: [['contiene', 'Contiene'], ['igual', 'Es igual a'], ['vacio', 'Está vacío'], ['ia', 'La IA responde una pregunta']],
      },
      { clave: 'valor', etiqueta: 'Valor', tipo: 'texto', defecto: '', visible: (c) => c.regla === 'contiene' || c.regla === 'igual' },
      { clave: 'pregunta', etiqueta: 'Pregunta de sí o no', tipo: 'texto', defecto: '', visible: (c) => c.regla === 'ia' },
      ...usaModelo((c) => c.regla === 'ia'),
    ],
  },
  aprobacion: {
    etiqueta: 'Aprobación', resumen: 'Se detiene hasta que una persona decide', entrada: true,
    salidas: [['si', 'Aprobado'], ['no', 'Rechazado']], admiteNotas: false,
    campos: [{ clave: 'mensaje', etiqueta: 'Qué se muestra', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true }],
  },
  fin: {
    etiqueta: 'Fin', resumen: 'Entrega el resultado', entrada: true, salidas: [], admiteNotas: false,
    campos: [{ clave: 'resultado', etiqueta: 'Resultado', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true }],
  },
}

export const NOMBRES_TIPO = Object.keys(TIPOS) as Tipo[]
export const configInicial = (tipo: Tipo): Config => Object.fromEntries(TIPOS[tipo].campos.map((c) => [c.clave, c.defecto]))
export const camposVisibles = (n: Pick<Nodo, 'tipo' | 'config'>) => TIPOS[n.tipo].campos.filter((c) => !c.visible || c.visible(n.config))

export class Aviso extends Error {}

const objeto = (v: unknown, que: string): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Aviso(`${que} no tiene el formato esperado.`)
  return v as Record<string, unknown>
}
const texto = (v: unknown, que: string, max = 20_000): string => {
  if (typeof v !== 'string') throw new Aviso(`${que} debe ser un texto.`)
  if (v.length > max) throw new Aviso(`${que} es demasiado largo (máximo ${max} caracteres).`)
  return v
}
const lista = (v: unknown, que: string, max: number): unknown[] => {
  if (!Array.isArray(v)) throw new Aviso(`${que} debe ser una lista.`)
  if (v.length > max) throw new Aviso(`${que} tiene demasiados elementos (máximo ${max}).`)
  return v
}
const ID = /^[a-z][a-z0-9_]{0,40}$/

/** Convierte datos ajenos en un flujo con la forma correcta, o lanza un Aviso. No comprueba si el flujo tiene sentido. */
export function leerFlujo(dato: unknown): Flujo {
  const f = objeto(dato, 'El flujo')
  if (f.version !== undefined && f.version !== 1) throw new Aviso('Este flujo es de otra versión de FlowSketch y no se puede abrir con esta.')
  const ids = new Set<string>()
  const nodos = lista(f.nodos, 'La lista de nodos', 100).map((v): Nodo => {
    const n = objeto(v, 'Un nodo')
    const id = texto(n.id, 'El id de un nodo')
    if (!ID.test(id) || ids.has(id)) throw new Aviso(`El id de nodo «${id.slice(0, 50)}» no es válido o está repetido.`)
    ids.add(id)
    if (!NOMBRES_TIPO.includes(n.tipo as Tipo)) throw new Aviso(`El tipo del nodo «${id}» no existe.`)
    const tipo = n.tipo as Tipo
    const recibido = objeto(n.config ?? {}, `La configuración de «${id}»`)
    const config = configInicial(tipo)
    for (const c of TIPOS[tipo].campos) {
      const valor = recibido[c.clave]
      if (valor === undefined) continue
      if (c.tipo === 'numero') {
        const num = typeof valor === 'number' || typeof valor === 'string' ? Number(valor) : NaN
        if (!Number.isInteger(num) || num < c.min! || num > c.max!) throw new Aviso(`«${c.etiqueta}» debe ser un número entre ${c.min} y ${c.max}.`)
        config[c.clave] = num
      } else {
        const t = texto(valor, `«${c.etiqueta}»`)
        if (c.opciones && !c.opciones.some(([o]) => o === t)) throw new Aviso(`«${c.etiqueta}» no admite el valor «${t.slice(0, 50)}».`)
        config[c.clave] = t
      }
    }
    const pos = (p: unknown) => (typeof p === 'number' && Number.isFinite(p) ? Math.round(Math.min(1e6, Math.max(-1e6, p))) : 0)
    return {
      id, tipo, config, x: pos(n.x), y: pos(n.y),
      nombre: texto(n.nombre, 'El nombre de un nodo', 60).trim(),
      notas: TIPOS[tipo].admiteNotas ? texto(n.notas ?? '', 'Las instrucciones', 4000) : '',
    }
  })
  const vistas = new Set<string>()
  const conexiones = lista(f.conexiones, 'La lista de conexiones', 300).map((v): Conexion => {
    const c = objeto(v, 'Una conexión')
    const desde = texto(c.desde, 'El origen de una conexión')
    const hasta = texto(c.hasta, 'El destino de una conexión')
    const origen = nodos.find((n) => n.id === desde)
    const destino = nodos.find((n) => n.id === hasta)
    if (!origen || !destino) throw new Aviso('Una conexión apunta a un nodo que no existe.')
    if (!TIPOS[origen.tipo].salidas.some(([s]) => s === c.salida)) throw new Aviso(`«${origen.nombre}» no tiene esa salida.`)
    if (!TIPOS[destino.tipo].entrada) throw new Aviso(`«${destino.nombre}» no admite entradas.`)
    const salida = c.salida as Salida
    const id = `${desde}-${salida}-${hasta}`
    if (vistas.has(id)) throw new Aviso('Hay una conexión repetida.')
    vistas.add(id)
    return { id, desde, salida, hasta }
  })
  const id = texto(f.id, 'El id del flujo', 64)
  if (!/^[\w-]+$/.test(id)) throw new Aviso('El id del flujo no es válido.')
  return { version: 1, id, nombre: texto(f.nombre, 'El nombre del flujo', 80).trim(), langsmith: f.langsmith === true, nodos, conexiones }
}

// Cada parte empieza y acaba en un carácter que no es espacio: así un texto con miles de espacios no la hace lenta.
export const REFERENCIA = /\{\{\s*([^\s{}](?:[^{}]*[^\s{}])?)\s*\}\}/g
const igual = (s: string) => s.trim().toLocaleLowerCase('es')

/** Lo que falta para poder crear el código. Una lista vacía significa que el flujo está listo. */
export function revisarFlujo(f: Flujo): Problema[] {
  const p: Problema[] = []
  if (!nombreArchivo(f.nombre)) p.push({ mensaje: 'Ponle un nombre al flujo.' })
  const inicios = f.nodos.filter((n) => n.tipo === 'inicio')
  if (inicios.length !== 1) p.push({ mensaje: inicios.length ? 'Solo puede haber un nodo Inicio.' : 'Añade un nodo Inicio.' })
  if (!f.nodos.some((n) => n.tipo === 'fin')) p.push({ mensaje: 'Añade un nodo Fin.' })

  const nombres = new Map<string, number>()
  for (const n of f.nodos) nombres.set(igual(n.nombre), (nombres.get(igual(n.nombre)) ?? 0) + 1)

  for (const n of f.nodos) {
    const def = TIPOS[n.tipo]
    if (!n.nombre) p.push({ nodo: n.id, mensaje: 'Un nodo no tiene nombre.' })
    else if (/[{}\r\n]/.test(n.nombre) || ['entrada', 'anterior'].includes(igual(n.nombre))) p.push({ nodo: n.id, mensaje: `«${n.nombre}» no puede usarse como nombre.` })
    else if (nombres.get(igual(n.nombre))! > 1) p.push({ nodo: n.id, mensaje: `Hay más de un nodo llamado «${n.nombre}».` })
    for (const [salida, etiqueta] of def.salidas) {
      const total = f.conexiones.filter((c) => c.desde === n.id && c.salida === salida).length
      const cual = etiqueta ? `la salida «${etiqueta}» de «${n.nombre}»` : `la salida de «${n.nombre}»`
      if (total === 0) p.push({ nodo: n.id, mensaje: `Conecta ${cual}.` })
      if (total > 1) p.push({ nodo: n.id, mensaje: `Deja una sola conexión en ${cual}.` })
    }
    for (const c of camposVisibles(n)) {
      const valor = String(n.config[c.clave] ?? '')
      if (!c.opcional && !valor.trim()) p.push({ nodo: n.id, mensaje: `Completa «${c.etiqueta}» en «${n.nombre}».` })
      if (c.plantilla) for (const [, ref] of valor.matchAll(REFERENCIA)) {
        if (!['entrada', 'anterior'].includes(igual(ref!)) && !nombres.has(igual(ref!))) p.push({ nodo: n.id, mensaje: `«${n.nombre}» usa {{${ref}}}, que no existe.` })
      }
    }
    if (n.tipo === 'documentos' && !carpetaValida(String(n.config.carpeta))) p.push({ nodo: n.id, mensaje: `La carpeta de «${n.nombre}» debe estar dentro del proyecto.` })
  }

  const recorrer = (desde: string[], pasos: (id: string) => string[]) => {
    const visto = new Set(desde)
    for (const id of visto) for (const s of pasos(id)) visto.add(s)
    return visto
  }
  if (inicios.length === 1) {
    const alcanza = recorrer([inicios[0]!.id], (id) => f.conexiones.filter((c) => c.desde === id).map((c) => c.hasta))
    const termina = recorrer(f.nodos.filter((n) => n.tipo === 'fin').map((n) => n.id), (id) => f.conexiones.filter((c) => c.hasta === id).map((c) => c.desde))
    for (const n of f.nodos) {
      if (!alcanza.has(n.id)) p.push({ nodo: n.id, mensaje: `«${n.nombre}» no está unido al Inicio.` })
      else if (!termina.has(n.id) && TIPOS[n.tipo].salidas.every(([s]) => f.conexiones.some((c) => c.desde === n.id && c.salida === s))) p.push({ nodo: n.id, mensaje: `Desde «${n.nombre}» nunca se llega a un Fin.` })
    }
  }
  return p
}

const carpetaValida = (c: string) => /^[^\\:*?"<>|`\x00-\x1f]{1,200}$/.test(c) && !c.startsWith('/') && !c.split('/').some((s) => s === '..' || s.startsWith('.'))

/** El nombre de carpeta de un flujo: minúsculas, sin acentos y sin nada que un sistema de archivos interprete. */
export function nombreArchivo(nombre: string): string {
  const s = nombre.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')
  return /^(con|prn|aux|nul|com\d|lpt\d)$/.test(s) ? `flujo-${s}` : s
}

/** Traduce {{Nombre del nodo}} al id que usa el código. */
export function traducirReferencias(t: string, nodos: Nodo[]): string {
  const ids = new Map(nodos.map((n) => [igual(n.nombre), n.id]))
  return t.replace(REFERENCIA, (todo, ref: string) => {
    const nombre = igual(ref)
    if (['entrada', 'anterior'].includes(nombre)) return `{{${nombre}}}`
    return ids.has(nombre) ? `{{${ids.get(nombre)}}}` : todo
  })
}

/** Coloca los nodos de izquierda a derecha según su distancia al Inicio. `solo` limita cuáles se mueven. */
export function ordenar(f: Flujo, solo?: Set<string>): Flujo {
  const nivel = new Map<string, number>()
  const cola = f.nodos.filter((n) => n.tipo === 'inicio').map((n) => n.id)
  for (const id of cola) nivel.set(id, 0)
  for (let i = 0; i < cola.length; i++) for (const c of f.conexiones) {
    if (c.desde === cola[i] && !nivel.has(c.hasta)) { nivel.set(c.hasta, nivel.get(c.desde)! + 1); cola.push(c.hasta) }
  }
  const filas = new Map<number, number>()
  const orden = [...cola, ...f.nodos.map((n) => n.id).filter((id) => !nivel.has(id))]
  const lugar = new Map<string, { x: number; y: number }>()
  for (const id of orden) {
    const col = nivel.get(id) ?? 0
    const fila = filas.get(col) ?? (nivel.has(id) ? 0 : 3)
    filas.set(col, fila + 1)
    lugar.set(id, { x: col * 270, y: fila * 150 })
  }
  return { ...f, nodos: f.nodos.map((n) => (solo && !solo.has(n.id) ? n : { ...n, ...lugar.get(n.id)! })) }
}
