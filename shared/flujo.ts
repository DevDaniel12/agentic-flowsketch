// El modelo de un flujo. Lo comparten el editor y el servidor.
import { leerOrigen, revisarOrigen, separarOrigenes } from './origenes.ts'
import { FORMATOS } from './salida.ts'

export type Tipo = 'inicio' | 'prompt' | 'modelo' | 'documentos' | 'herramienta' | 'condicion' | 'rutas' | 'evaluador' | 'orquestador' | 'unir' | 'aprobacion' | 'fin'
export type Salida = 'salida' | 'si' | 'no' | `ruta_${number}`
export type Lado = 'arriba' | 'derecha' | 'abajo' | 'izquierda'
export type Valor = string | number
export type Config = Record<string, Valor>
export type Nodo = { id: string; tipo: Tipo; nombre: string; x: number; y: number; config: Config; notas: string }
/** Los lados solo dicen por dónde se dibuja la línea. Sin ellos sale por la derecha y entra por la izquierda. */
export type Conexion = { id: string; desde: string; salida: Salida; hasta: string; ladoDesde?: Lado; ladoHasta?: Lado }
export type Flujo = { version: 1; id: string; nombre: string; langsmith: boolean; vueltas?: number; nodos: Nodo[]; conexiones: Conexion[]; carpeta?: string; peticion?: string }
export const VUELTAS_DEFECTO = 15
export const VUELTAS_MIN = 1
export const VUELTAS_MAX = 50
export const topeVueltas = (f: Pick<Flujo, 'vueltas'>): number => {
  const n = Number(f.vueltas)
  return Number.isInteger(n) && n >= VUELTAS_MIN && n <= VUELTAS_MAX ? n : VUELTAS_DEFECTO
}
export type Problema = { nodo?: string; mensaje: string }

export type Campo = {
  clave: string
  etiqueta: string
  /** `lista` guarda un elemento por línea. */
  tipo: 'texto' | 'parrafo' | 'numero' | 'opcion' | 'lista'
  defecto: Valor
  opciones?: [valor: string, etiqueta: string][]
  ayuda?: string
  plantilla?: boolean
  opcional?: boolean
  min?: number
  max?: number
  /** Un número que se elige con un deslizador. */
  deslizador?: boolean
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
    clave: 'proveedor', etiqueta: 'Proveedor', tipo: 'opcion', defecto: 'cursor', visible,
    ayuda: 'Cursor, Antigravity y Claude Code usan la sesión de tu equipo, sin clave de pago. Los demás necesitan una clave de pago.',
    opciones: [['cursor', 'Cursor (tu sesión)'], ['antigravity', 'Antigravity (tu sesión)'], ['claude-code', 'Claude Code (tu suscripción)'], ['anthropic', 'Anthropic'], ['openai', 'OpenAI'], ['google', 'Google']],
  },
  {
    clave: 'modelo', etiqueta: 'Modelo', tipo: 'texto', defecto: 'claude-opus-5-6',
    visible: (c) => (c.proveedor === 'anthropic' || c.proveedor === 'openai' || c.proveedor === 'google') && (!visible || visible(c)),
    ayuda: 'El identificador exacto que usa tu proveedor.',
  },
  {
    clave: 'modeloClaude', etiqueta: 'Modelo', tipo: 'opcion', defecto: 'cuenta',
    visible: (c) => c.proveedor === 'claude-code' && (!visible || visible(c)),
    opciones: [['cuenta', 'El de tu cuenta'], ['haiku', 'Haiku'], ['sonnet', 'Sonnet'], ['opus', 'Opus'], ['fable', 'Fable (puede pedir créditos)']],
  },
  {
    clave: 'modeloCursor', etiqueta: 'Modelo', tipo: 'opcion', defecto: 'grok-4.7-high',
    visible: (c) => c.proveedor === 'cursor' && (!visible || visible(c)),
    opciones: [['grok-4.7-high', 'Grok 4.7 High'], ['grok-4.7-medium', 'Grok 4.7 Medium'], ['grok-4.7-low', 'Grok 4.7 Low'], ['grok-4.7-xhigh', 'Grok 4.7 Extra High'], ['composer-2.5', 'Composer 2.5'], ['auto', 'El de Cursor'], ['cursor-grok-4.6-high', 'Grok 4.6']],
  },
  {
    clave: 'modeloAgy', etiqueta: 'Modelo', tipo: 'opcion', defecto: 'gemini-helium-high',
    visible: (c) => c.proveedor === 'antigravity' && (!visible || visible(c)),
    opciones: [
      ['gemini-helium-high', 'Gemini Helium High'], ['gemini-helium-xhigh', 'Gemini Helium Extra High'], ['gemini-helium-medium', 'Gemini Helium Medium'], ['gemini-helium-low', 'Gemini Helium Low'],
      ['gemini-4-hydrogen-high', 'Gemini 4 Hydrogen High'], ['gemini-4-hydrogen-xhigh', 'Gemini 4 Hydrogen Extra High'], ['gemini-4-hydrogen-medium', 'Gemini 4 Hydrogen Medium'], ['gemini-4-hydrogen-low', 'Gemini 4 Hydrogen Low'],
    ],
  },
]
/** Si el nodo llama a un modelo. */
export const usaIA = (n: Nodo) => camposVisibles(n).some((c) => c.clave === 'proveedor')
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
      { clave: 'agente', etiqueta: 'Carpeta o enlace del agente', tipo: 'texto', defecto: '', opcional: true, ayuda: 'La ruta de una carpeta o un enlace donde están sus instrucciones y skills.' },
    ],
  },
  documentos: {
    etiqueta: 'Documentos', resumen: 'Busca en tus carpetas, en páginas públicas o en Google Drive', entrada: true,
    salidas: [['salida', '']], admiteNotas: true,
    campos: [
      { clave: 'origen', etiqueta: 'Carpetas o enlaces', tipo: 'lista', defecto: '', ayuda: 'Uno por línea: la ruta de una carpeta, una página pública o un enlace de Google Drive.' },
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
      {
        clave: 'navegadores', etiqueta: 'Navegadores', tipo: 'numero', defecto: 1, min: 1, max: 10, deslizador: true, visible: servicioEs('web'),
        ayuda: 'Cuántos navegadores pide este nodo. Al empezar se abre el máximo pedido por cualquier nodo web. Con más de uno, varias páginas pueden abrirse a la vez.',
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
  rutas: {
    etiqueta: 'Rutas', resumen: 'La IA elige uno de varios caminos', entrada: true, salidas: [], admiteNotas: true,
    campos: [
      { clave: 'texto', etiqueta: 'Texto que se clasifica', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true },
      { clave: 'rutas', etiqueta: 'Caminos', tipo: 'lista', defecto: 'Ventas\nSoporte\nOtro', ayuda: 'Entre 2 y 8 nombres distintos.' },
      { clave: 'criterio', etiqueta: 'Cómo elegir', tipo: 'parrafo', defecto: '', opcional: true },
      ...usaModelo(),
    ],
  },
  evaluador: {
    etiqueta: 'Evaluador', resumen: 'Revisa un resultado y pide corregirlo', entrada: true,
    salidas: [['si', 'Listo'], ['no', 'Corregir']], admiteNotas: true,
    campos: [
      { clave: 'texto', etiqueta: 'Texto que se evalúa', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true },
      { clave: 'criterio', etiqueta: 'Qué debe cumplir', tipo: 'parrafo', defecto: '', plantilla: true },
      { clave: 'intentos', etiqueta: 'Correcciones como máximo', tipo: 'numero', defecto: 3, min: 1, max: 15, ayuda: 'Al llegar al límite, sigue por «Listo» con la última versión y lo avisa. No puede pasar de las vueltas del flujo.' },
      ...usaModelo(),
    ],
  },
  orquestador: {
    etiqueta: 'Orquestador', resumen: 'Divide un trabajo en tareas y las reparte', entrada: true,
    salidas: [['salida', '']], admiteNotas: true,
    campos: [
      { clave: 'objetivo', etiqueta: 'Trabajo que se divide', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true, ayuda: 'Cada nodo conectado recibe su tarea en {{tarea}}.' },
      { clave: 'maximo', etiqueta: 'Tareas como máximo', tipo: 'numero', defecto: 3, min: 1, max: 10 },
      ...usaModelo(),
    ],
  },
  unir: {
    etiqueta: 'Unir', resumen: 'Espera a varios caminos y junta sus resultados', entrada: true,
    salidas: [['salida', '']], admiteNotas: false,
    campos: [{ clave: 'texto', etiqueta: 'Resultado', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true, ayuda: '{{anterior}} contiene los resultados de todos los caminos.' }],
  },
  aprobacion: {
    etiqueta: 'Aprobación', resumen: 'Se detiene hasta que una persona decide', entrada: true,
    salidas: [['si', 'Aprobado'], ['no', 'Rechazado']], admiteNotas: false,
    campos: [{ clave: 'mensaje', etiqueta: 'Qué se muestra', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true }],
  },
  fin: {
    etiqueta: 'Fin', resumen: 'Entrega el resultado', entrada: true, salidas: [], admiteNotas: false,
    campos: [
      { clave: 'formato', etiqueta: 'Tipo de resultado', tipo: 'opcion', defecto: 'texto', opciones: FORMATOS, ayuda: 'El nodo con IA que escribe el resultado recibe este formato. Todo menos el texto se guarda también como archivo.' },
      { clave: 'resultado', etiqueta: 'Resultado', tipo: 'parrafo', defecto: '{{anterior}}', plantilla: true },
    ],
  },
}

export const NOMBRES_TIPO = Object.keys(TIPOS) as Tipo[]
export const LADOS: Lado[] = ['arriba', 'derecha', 'abajo', 'izquierda']
export const MAX_RUTAS = 8
export const separarRutas = (t: string): string[] => t.split('\n').map((r) => r.trim()).filter(Boolean)
/** Las salidas de un nodo. Las de Rutas dependen de sus caminos, por posición: ruta_1, ruta_2… */
export const salidasDe = (n: Pick<Nodo, 'tipo' | 'config'>): [Salida, string][] =>
  n.tipo === 'rutas' ? separarRutas(String(n.config.rutas)).slice(0, MAX_RUTAS).map((r, i) => [`ruta_${i + 1}`, r]) : TIPOS[n.tipo].salidas
/** Una salida sin nombre puede ir a varios nodos, que trabajan a la vez. Las que eligen un camino llevan una sola conexión. */
export const admiteVarias = (salida: Salida): boolean => salida === 'salida'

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
    if (tipo === 'documentos' && recibido.origen === undefined) recibido.origen = recibido.carpeta // Nombre anterior del campo.
    if (tipo === 'modelo' && !String(recibido.agente ?? '').trim() && typeof f.agente === 'string') recibido.agente = f.agente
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
    // Más lejos no se puede dibujar: las cuentas de las líneas perderían precisión.
    const pos = (p: unknown) => (typeof p === 'number' && Number.isFinite(p) ? Math.max(-1e6, Math.min(1e6, Math.round(p))) : 0)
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
    if (!salidasDe(origen).some(([s]) => s === c.salida)) throw new Aviso(`«${origen.nombre}» no tiene esa salida.`)
    if (!TIPOS[destino.tipo].entrada) throw new Aviso(`«${destino.nombre}» no admite entradas.`)
    const salida = c.salida as Salida
    const id = `${desde}-${salida}-${hasta}`
    if (vistas.has(id)) throw new Aviso('Hay una conexión repetida.')
    vistas.add(id)
    const lado = (clave: 'ladoDesde' | 'ladoHasta') => {
      if (c[clave] === undefined) return {}
      if (!LADOS.includes(c[clave] as Lado)) throw new Aviso('Una conexión tiene un lado que no existe.')
      return { [clave]: c[clave] as Lado }
    }
    return { id, desde, salida, hasta, ...lado('ladoDesde'), ...lado('ladoHasta') }
  })
  const id = texto(f.id, 'El id del flujo', 64)
  if (!/^[\w-]+$/.test(id)) throw new Aviso('El id del flujo no es válido.')
  const ruta = (v: unknown, que: string) => {
    if (v === undefined || v === '') return undefined
    const t = texto(v, que, 500).trim()
    if (!/^([a-zA-Z]:[\\/]|\/)/.test(t) || t.includes('\0') || t.split(/[\\/]/).includes('..')) throw new Aviso(`${que} no es una carpeta válida.`)
    return t
  }
  const carpeta = ruta(f.carpeta, 'La carpeta del flujo')
  const peticion = f.peticion === undefined || f.peticion === '' ? undefined : texto(f.peticion, 'La petición', 10_000).trim()
  const vueltas = f.vueltas === undefined ? VUELTAS_DEFECTO : Number(f.vueltas)
  if (!Number.isInteger(vueltas) || vueltas < VUELTAS_MIN || vueltas > VUELTAS_MAX) throw new Aviso(`«Vueltas como máximo» debe ser un número entre ${VUELTAS_MIN} y ${VUELTAS_MAX}.`)
  return { version: 1, id, nombre: texto(f.nombre, 'El nombre del flujo', 80).trim(), langsmith: f.langsmith === true, vueltas, nodos, conexiones, ...(carpeta ? { carpeta } : {}), ...(peticion ? { peticion } : {}) }
}

// Cada parte empieza y acaba en un carácter que no es espacio: así un texto con miles de espacios no la hace lenta.
export const REFERENCIA = /\{\{\s*([^\s{}](?:[^{}]*[^\s{}])?)\s*\}\}/g
const igual = (s: string) => s.trim().toLocaleLowerCase('es')

const RESERVADOS = ['entrada', 'anterior', 'tarea']
/** Los nodos que pueden recibir tareas de un orquestador. */
const TRABAJADORES: Tipo[] = ['prompt', 'modelo', 'documentos', 'herramienta']

const recorrer = (desde: string[], pasos: (id: string) => string[]): Set<string> => {
  const visto = new Set(desde)
  for (const id of visto) for (const s of pasos(id)) visto.add(s)
  return visto
}

/** Recorre el flujo desde el Inicio. `orden` pone cada nodo detrás de los que llevan a él, y `vueltas` son las conexiones que regresan a un nodo anterior. */
function recorrido(f: Flujo): { orden: string[]; vueltas: Set<Conexion> } {
  const orden: string[] = []
  const vueltas = new Set<Conexion>()
  const abiertos = new Set<string>()
  const vistos = new Set<string>()
  const visitar = (id: string) => {
    vistos.add(id)
    abiertos.add(id)
    for (const c of f.conexiones.filter((x) => x.desde === id).reverse()) {
      if (abiertos.has(c.hasta)) vueltas.add(c)
      else if (!vistos.has(c.hasta)) visitar(c.hasta)
    }
    abiertos.delete(id)
    orden.unshift(id)
  }
  for (const n of f.nodos) if (n.tipo === 'inicio' && !vistos.has(n.id)) visitar(n.id)
  return { orden, vueltas }
}

/** Para cada nodo, a cuáles se llega desde él. */
function alcances(f: Flujo): Map<string, Set<string>> {
  const siguientes = new Map(f.nodos.map((n) => [n.id, f.conexiones.filter((c) => c.desde === n.id).map((c) => c.hasta)]))
  return new Map(f.nodos.map((n) => [n.id, recorrer(siguientes.get(n.id)!, (id) => siguientes.get(id)!)]))
}

/**
 * Qué nodos pueden estar en marcha a la vez, sin suponer cuánto tarda cada uno.
 * - `aLaVez`: para cada nodo, los que pueden coincidir con él.
 * - `dobles`: los nodos que ejecutarían dos caminos distintos, a la vez o uno después de otro.
 * - `esperas`: para cada Unir, los nodos donde puede haber un camino que todavía va a llegar.
 * - `alcanza`: para cada nodo, a cuáles se llega desde él.
 */
export function analizarCaminos(f: Flujo): { aLaVez: Map<string, Set<string>>; dobles: Set<string>; esperas: Map<string, string[]>; alcanza: Map<string, Set<string>> } {
  const nodos = new Map(f.nodos.map((n) => [n.id, n]))
  const { orden, vueltas } = recorrido(f)
  const siguientes = new Map(f.nodos.map((n) => [n.id, f.conexiones.filter((c) => c.desde === n.id)]))
  const alcanza = alcances(f)
  // Una vuelta de bucle regresa a un nodo por el que ya se pasó siempre. Si se podía llegar sin pasar por él, no es una vuelta.
  const inicios = f.nodos.filter((n) => n.tipo === 'inicio').map((n) => n.id)
  const bucle = new Set([...vueltas].filter((c) => !recorrer(inicios.filter((id) => id !== c.hasta), (id) => siguientes.get(id)!.map((x) => x.hasta).filter((h) => h !== c.hasta)).has(c.desde)))
  const esUnir = (id: string) => nodos.get(id)!.tipo === 'unir'
  // Un camino no puede dar él solo otra vuelta al bucle donde está el Unir: antes tiene que pasar por él. Esas conexiones no cuentan para saber quién va a llegar.
  const dentro = (c: Conexion, id: string) => id === c.hasta || recorrer([c.desde], (x) => (x === c.hasta ? [] : f.conexiones.filter((y) => y.hasta === x).map((y) => y.desde))).has(id)
  const llegan = new Map(f.nodos.filter((n) => n.tipo === 'unir').map((n) => {
    const validas = f.conexiones.filter((c) => !(bucle.has(c) && dentro(c, n.id)))
    return [n.id, recorrer([n.id], (id) => validas.filter((c) => c.hasta === id).map((c) => c.desde))]
  }))
  const retiene = (id: string, unir: string) => id !== unir && llegan.get(unir)!.has(id)

  const aLaVez = new Map(f.nodos.map((n) => [n.id, new Set<string>()]))
  const dobles = new Set<string>()
  // Dos caminos separados: dónde está cada uno y un nodo por el que ya pasó el primero. Si el segundo llega a ese nodo, se ejecuta dos veces.
  const casos: [visto: string, uno: string, otro: string][] = []
  const vistos = new Set<string>()
  const anotar = (visto: string, uno: string, otro: string) => {
    if (uno === otro && esUnir(uno)) return
    aLaVez.get(uno)!.add(otro)
    aLaVez.get(otro)!.add(uno)
    if (visto === otro) dobles.add(otro)
    // Si ya se sabe que se repite, basta con seguir a cada pareja una vez.
    if (dobles.has(visto) && visto !== uno) return
    const clave = `${visto} ${uno} ${otro}`
    if (!vistos.has(clave)) { vistos.add(clave); casos.push([visto, uno, otro]) }
  }
  for (const id of orden) {
    const n = nodos.get(id)!
    const repite = n.tipo === 'orquestador'
    // Un orquestador con una sola tarea no pone a nadie a trabajar a la vez.
    const juntos = repite && n.config.maximo === 1 ? [] : siguientes.get(id)!.filter((c) => admiteVarias(c.salida)).map((c) => c.hasta)
    juntos.forEach((a, i) => juntos.slice(repite ? i : i + 1).forEach((b) => { anotar(a, a, b); anotar(b, b, a) }))
  }
  for (const [visto, uno, otro] of casos) {
    if (!esUnir(uno) || !retiene(otro, uno)) for (const c of siguientes.get(uno)!) { anotar(visto, c.hasta, otro); anotar(c.hasta, c.hasta, otro) }
    if (!esUnir(otro) || !retiene(uno, otro)) for (const c of siguientes.get(otro)!) anotar(visto, uno, c.hasta)
  }
  const esperas = new Map(f.nodos.filter((n) => n.tipo === 'unir').map((n) => [n.id, [...aLaVez.get(n.id)!].filter((id) => retiene(id, n.id))]))
  return { aLaVez, dobles, esperas, alcanza }
}

const PASOS = 100
const MAX_CORRECCIONES = 1000

/** Pasos que piden los evaluadores para gastar todas sus correcciones. */
function pasosDeEvaluadores(f: Flujo): number {
  const alcanza = alcances(f)
  const juntos = (a: string, b: string) => alcanza.get(a)!.has(b) && alcanza.get(b)!.has(a)
  const corrigen = f.nodos.filter((n) => n.tipo === 'evaluador' && f.conexiones.some((c) => c.desde === n.id && c.salida === 'no' && juntos(n.id, c.hasta)))
  let pasos = PASOS
  corrigen.forEach((e, i) => {
    // Los evaluadores de un mismo grupo de bucles se cuentan juntos, con el primero de ellos.
    const grupo = corrigen.filter((x) => juntos(x.id, e.id))
    if (corrigen.indexOf(grupo[0]!) < i) return
    const nodos = f.nodos.filter((n) => juntos(n.id, e.id)).length
    pasos += nodos * grupo.reduce((total, x) => total * (Number(x.config.intentos) + 1), 1)
  })
  return pasos
}

/**
 * Cuántos pasos puede dar el flujo antes de suponer que da vueltas sin fin. A los de siempre se suman los que necesitan los
 * evaluadores para gastar todas sus correcciones, y los de los ciclos que corta «Vueltas como máximo».
 */
export function limitePasos(f: Flujo): number {
  const alcanza = alcances(f)
  const enCiclo = f.nodos.filter((n) => alcanza.get(n.id)!.has(n.id)).length
  return pasosDeEvaluadores(f) + (enCiclo ? enCiclo * topeVueltas(f) : 0)
}

/** Los diseños que se ejecutarían mal: nodos repetidos, esperas sin fin, tareas sin recoger y datos que aún no existen. */
function revisarCaminos(f: Flujo): Problema[] {
  const p: Problema[] = []
  const nodos = new Map(f.nodos.map((n) => [n.id, n]))
  const nombre = (id: string) => `«${nodos.get(id)!.nombre}»`
  const { aLaVez, dobles, esperas, alcanza } = analizarCaminos(f)
  const entradas = (id: string) => f.conexiones.filter((c) => c.hasta === id)
  const trabaja = new Set(f.conexiones.filter((c) => nodos.get(c.desde)!.tipo === 'orquestador').map((c) => c.hasta))

  for (const id of trabaja) {
    const jefe = nombre(entradas(id).find((c) => nodos.get(c.desde)!.tipo === 'orquestador')!.desde)
    const salen = f.conexiones.filter((c) => c.desde === id)
    if (!TRABAJADORES.includes(nodos.get(id)!.tipo)) p.push({ nodo: id, mensaje: `${nombre(id)} no puede recibir tareas de ${jefe}. Conecta ahí un nodo Prompt, Modelo, Documentos o Herramienta.` })
    else if (salen.length > 1 || salen.some((c) => nodos.get(c.hasta)!.tipo !== 'unir')) p.push({ nodo: id, mensaje: `${nombre(id)} recibe tareas de ${jefe}: conéctalo directamente a un nodo Unir, y solo a él.` })
    if (entradas(id).some((c) => nodos.get(c.desde)!.tipo !== 'orquestador')) p.push({ nodo: id, mensaje: `${nombre(id)} recibe tareas de ${jefe}: quita sus otras conexiones de entrada.` })
  }

  // Lo que va detrás de un nodo repetido también se repite: basta con señalar el primero.
  const repetidos = f.nodos.map((n) => n.id).filter((id) => dobles.has(id))
  const primeros = repetidos.filter((id) => entradas(id).some((c) => !dobles.has(c.desde) && aLaVez.get(id)!.has(c.desde)))
  for (const id of primeros.length || p.length ? primeros : repetidos) if (!trabaja.has(id)) p.push({ nodo: id, mensaje: `${nombre(id)} se ejecutaría dos veces, porque le llegan caminos que trabajan a la vez. Antes de él, usa un nodo Unir.` })

  const espera = (id: string) => esperas.get(id)!.filter((e) => esperas.has(e))
  for (const id of esperas.keys()) if (recorrer(espera(id), espera).has(id)) p.push({ nodo: id, mensaje: `${nombre(id)} y otro nodo Unir se esperarían el uno al otro. Junta sus caminos en un solo nodo Unir.` })

  const web = f.nodos.filter((n) => n.tipo === 'herramienta' && n.config.servicio === 'web').map((n) => n.id)
  const navegadoresDe = (id: string) => Math.max(1, Number(nodos.get(id)!.config.navegadores) || 1)
  web.forEach((a, i) => {
    if (trabaja.has(a) && aLaVez.get(a)!.has(a)) {
      const jefe = nodos.get(entradas(a).find((c) => nodos.get(c.desde)!.tipo === 'orquestador')!.desde)!
      const maximo = Number(jefe.config.maximo)
      const hay = navegadoresDe(a)
      if (hay < maximo) p.push({ nodo: a, mensaje: hay === 1 ? `${nombre(a)} haría varias tareas a la vez y solo hay un navegador. Deja en 1 las tareas como máximo o usa otro nodo.` : `${nombre(a)} haría hasta ${maximo} tareas a la vez y hay ${hay} navegadores. Sube «Navegadores» o baja las tareas como máximo.` })
    }
    for (const b of web.slice(i + 1)) if (aLaVez.get(a)!.has(b)) {
      const hay = Math.max(navegadoresDe(a), navegadoresDe(b))
      if (hay < 2) p.push({ nodo: b, mensaje: `${nombre(a)} y ${nombre(b)} usarían a la vez el mismo navegador. Pon uno detrás de otro.` })
    }
  })
  // Tres nodos web a la vez necesitan tres navegadores, aunque cada pareja quepa en dos.
  for (const a of web) {
    const grupo = web.filter((b) => b === a || aLaVez.get(a)!.has(b))
    const hay = Math.max(...grupo.map(navegadoresDe))
    if (grupo.length > hay && hay >= 2 && grupo[0] === a) p.push({ nodo: a, mensaje: `${grupo.map(nombre).join(', ')} usarían a la vez ${grupo.length} navegadores y hay ${hay}. Sube «Navegadores» o ponlos uno detrás de otro.` })
  }

  if (pasosDeEvaluadores(f) > PASOS + MAX_CORRECCIONES) {
    const mayor = f.nodos.filter((n) => n.tipo === 'evaluador' && alcanza.get(n.id)!.has(n.id)).reduce((a, b) => (Number(b.config.intentos) > Number(a.config.intentos) ? b : a))
    p.push({ nodo: mayor.id, mensaje: `Con tantas correcciones, el flujo podría dar más de ${MAX_CORRECCIONES} pasos. Baja «Correcciones como máximo» en ${nombre(mayor.id)} o en otro Evaluador.` })
  }
  const vueltas = topeVueltas(f)
  for (const n of f.nodos) if (n.tipo === 'evaluador' && Number(n.config.intentos) > vueltas) {
    p.push({ nodo: n.id, mensaje: `«${n.nombre}» pide ${n.config.intentos} correcciones y el flujo admite ${vueltas} vueltas. Baja «Correcciones como máximo» o sube «Vueltas como máximo».` })
  }

  const ids = new Map(f.nodos.map((n) => [igual(n.nombre), n.id]))
  for (const n of f.nodos) {
    const usadas = new Set(camposVisibles(n).filter((c) => c.plantilla).flatMap((c) => [...String(n.config[c.clave] ?? '').matchAll(REFERENCIA)].map(([, ref]) => igual(ref!))))
    if (usadas.has('tarea') && !trabaja.has(n.id)) p.push({ nodo: n.id, mensaje: `«${n.nombre}» usa {{tarea}}, que solo existe en los nodos conectados a un Orquestador.` })
    for (const ref of usadas) {
      const id = RESERVADOS.includes(ref) ? undefined : ids.get(ref)
      if (id && id !== n.id && aLaVez.get(n.id)!.has(id) && !alcanza.get(id)!.has(n.id)) p.push({ nodo: n.id, mensaje: `«${n.nombre}» usa {{${nodos.get(id)!.nombre}}}, que trabaja a la vez y aún no tiene resultado. Úsalo después de un nodo Unir.` })
    }
  }
  return p
}

/**
 * «Tarea» se podía usar como nombre antes de que existiera el Orquestador. Al abrir un flujo de entonces, el nodo y sus
 * referencias pasan a llamarse «Tarea 1». Con un Orquestador, {{tarea}} ya es la que él reparte y no se toca nada.
 */
export function renovarNombres(f: Flujo): Flujo {
  const suyos = f.nodos.filter((n) => igual(n.nombre) === 'tarea')
  if (suyos.length !== 1 || f.nodos.some((n) => n.tipo === 'orquestador')) return f
  const usados = new Set(f.nodos.map((n) => igual(n.nombre)))
  let i = 1
  while (usados.has(`tarea ${i}`)) i++
  const nombre = `${suyos[0]!.nombre} ${i}`
  const cambiar = (t: Valor) => (typeof t === 'string' ? t.replace(REFERENCIA, (todo, ref: string) => (igual(ref) === 'tarea' ? `{{${nombre}}}` : todo)) : t)
  return { ...f, nodos: f.nodos.map((n) => ({
    ...n,
    nombre: n === suyos[0] ? nombre : n.nombre,
    config: { ...n.config, ...Object.fromEntries(TIPOS[n.tipo].campos.filter((c) => c.plantilla).map((c) => [c.clave, cambiar(n.config[c.clave]!)])) },
  })) }
}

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
    if (!n.nombre) p.push({ nodo: n.id, mensaje: 'Un nodo no tiene nombre.' })
    else if (/[{}\r\n]/.test(n.nombre) || RESERVADOS.includes(igual(n.nombre))) p.push({ nodo: n.id, mensaje: `«${n.nombre}» no puede usarse como nombre.` })
    else if (nombres.get(igual(n.nombre))! > 1) p.push({ nodo: n.id, mensaje: `Hay más de un nodo llamado «${n.nombre}».` })
    for (const [salida, etiqueta] of salidasDe(n)) {
      const total = f.conexiones.filter((c) => c.desde === n.id && c.salida === salida).length
      const cual = etiqueta ? `la salida «${etiqueta}» de «${n.nombre}»` : `la salida de «${n.nombre}»`
      if (total === 0) p.push({ nodo: n.id, mensaje: `Conecta ${cual}.` })
      if (total > 1 && !admiteVarias(salida)) p.push({ nodo: n.id, mensaje: `Deja una sola conexión en ${cual}.` })
    }
    for (const c of camposVisibles(n)) {
      const valor = String(n.config[c.clave] ?? '')
      if (!c.opcional && !valor.trim()) p.push({ nodo: n.id, mensaje: `Completa «${c.etiqueta}» en «${n.nombre}».` })
      if (c.plantilla) for (const [, ref] of valor.matchAll(REFERENCIA)) {
        if (!RESERVADOS.includes(igual(ref!)) && !nombres.has(igual(ref!))) p.push({ nodo: n.id, mensaje: `«${n.nombre}» usa {{${ref}}}, que no existe.` })
      }
    }
    if (n.tipo === 'rutas') {
      const rutas = separarRutas(String(n.config.rutas))
      if (rutas.length < 2 || rutas.length > MAX_RUTAS || new Set(rutas.map(igual)).size < rutas.length) p.push({ nodo: n.id, mensaje: `«${n.nombre}» necesita entre 2 y ${MAX_RUTAS} caminos con nombres distintos.` })
    }
    if (f.conexiones.some((c) => c.desde === n.id && !salidasDe(n).some(([s]) => s === c.salida))) p.push({ nodo: n.id, mensaje: `«${n.nombre}» tiene una conexión desde una salida que ya no existe. Bórrala.` })
    if (n.tipo === 'documentos') for (const o of separarOrigenes(String(n.config.origen))) { const mensaje = revisarOrigen(o); if (mensaje) p.push({ nodo: n.id, mensaje }) }
    if (n.tipo === 'modelo') {
      const agente = String(n.config.agente ?? '').trim()
      if (agente) {
        const origen = leerOrigen(agente)
        if (typeof origen === 'string') p.push({ nodo: n.id, mensaje: origen })
        else if (origen.tipo === 'carpeta' && !origen.absoluta) p.push({ nodo: n.id, mensaje: `En «${n.nombre}» escribe la ruta completa de la carpeta del agente, o un enlace.` })
        else if (origen.tipo === 'drive') p.push({ nodo: n.id, mensaje: `En «${n.nombre}» usa la ruta de una carpeta o un enlace público, no uno de Drive.` })
      }
    }
  }

  if (inicios.length === 1) {
    const alcanza = recorrer([inicios[0]!.id], (id) => f.conexiones.filter((c) => c.desde === id).map((c) => c.hasta))
    const termina = recorrer(f.nodos.filter((n) => n.tipo === 'fin').map((n) => n.id), (id) => f.conexiones.filter((c) => c.hasta === id).map((c) => c.desde))
    for (const n of f.nodos) {
      if (!alcanza.has(n.id)) p.push({ nodo: n.id, mensaje: `«${n.nombre}» no está unido al Inicio.` })
      else if (!termina.has(n.id) && salidasDe(n).every(([s]) => f.conexiones.some((c) => c.desde === n.id && c.salida === s))) p.push({ nodo: n.id, mensaje: `Desde «${n.nombre}» nunca se llega a un Fin.` })
    }
  }
  return [...p, ...revisarCaminos(f)]
}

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
    if (RESERVADOS.includes(nombre)) return `{{${nombre}}}`
    return ids.has(nombre) ? `{{${ids.get(nombre)}}}` : todo
  })
}

/** Coloca los nodos de izquierda a derecha, cada uno detrás de los que llevan a él. Las vueltas van por debajo. `solo` limita cuáles se mueven. */
export function ordenar(f: Flujo, solo?: Set<string>): Flujo {
  const { orden: cola, vueltas } = recorrido(f)
  const nivel = new Map(cola.map((id) => [id, 0]))
  for (const id of cola) for (const c of f.conexiones) {
    if (c.desde === id && !vueltas.has(c)) nivel.set(c.hasta, Math.max(nivel.get(c.hasta)!, nivel.get(id)! + 1))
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
  const conLados = (c: Conexion): Conexion => {
    if (solo || !vueltas.has(c) || c.ladoDesde || c.ladoHasta) return c
    return { ...c, ladoDesde: lugar.get(c.desde)!.y > lugar.get(c.hasta)!.y ? 'izquierda' : 'abajo', ladoHasta: 'abajo' }
  }
  return { ...f, nodos: f.nodos.map((n) => (solo && !solo.has(n.id) ? n : { ...n, ...lugar.get(n.id)! })), conexiones: f.conexiones.map(conLados) }
}
