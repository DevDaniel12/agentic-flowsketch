// Ejecuta un proyecto creado, sin instalarlo, y cuenta al editor por dónde va.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { parseEnv } from 'node:util'
import { detener } from '../shared/claude-code.ts'
import { Aviso, usaIA, type Flujo } from '../shared/flujo.ts'
import { leerOrigen, separarOrigenes, usaDrive } from '../shared/origenes.ts'
import type { Entrega } from '../shared/salida.ts'
import { PROVEEDORES, RAIZ } from './codigo.ts'
import { carpetaDe, sinEnlaces } from './proyecto.ts'

/** Lo que recibe el editor, una línea de JSON cada vez. */
export type Suceso =
  | { tipo: 'abierta'; ejecucion: string }
  | { tipo: 'nodo'; id: string; estado: 'empieza' | 'espera' | 'falla'; accion?: string; nombre?: string }
  | { tipo: 'nodo'; id: string; estado: 'termina'; salida?: string; hacia?: string[]; accion?: string; nombre?: string; resultado?: string }
  | { tipo: 'aprobar'; id: string; titulo: string; detalle: string }
  | { tipo: 'aviso'; texto: string }
  /** Hay que abrir este enlace para conectar la cuenta de Google. */
  | { tipo: 'google'; url: string }
  | { tipo: 'fin'; entregas: Entrega[]; carpeta: string }
  | { tipo: 'error'; mensaje: string; google?: boolean }

/** Las pruebas cambian cómo se abre el programa. */
export type Programa = { args?: string[]; entorno?: NodeJS.ProcessEnv }

const AVISO_PESO = 1_000_000_000
const EXTENSION = /\.(pdf|docx|pptx|md|markdown|txt|csv)$/i
const peso = (n: number) => `${(n / 1_000_000_000).toFixed(1)} GB`

/** Las carpetas de documentos que están dentro del proyecto. */
const carpetasPropias = (f: Flujo): string[] => [...new Set(f.nodos.filter((n) => n.tipo === 'documentos').flatMap((n) => separarOrigenes(String(n.config.origen))))]
  .filter((o) => { const r = leerOrigen(o); return typeof r !== 'string' && r.tipo === 'carpeta' && !r.absoluta })

async function dentroDe(carpeta: string, ruta: string): Promise<string> {
  const destino = path.resolve(carpeta, ruta)
  if (!destino.startsWith(carpeta + path.sep)) throw new Aviso(`La carpeta «${ruta}» está fuera del proyecto. Pon ahí los documentos a mano.`)
  await sinEnlaces(carpeta, path.relative(carpeta, destino).replaceAll(path.sep, '/'))
  return destino
}

export type Documentos = { carpeta: string; archivos: string[]; aviso?: string }[]
/** Los documentos que hay en las carpetas del proyecto. Crea las que falten. */
export async function listarDocumentos(f: Flujo, base: string): Promise<Documentos> {
  const proyecto = await carpetaDe(f, base)
  return Promise.all(carpetasPropias(f).map(async (carpeta) => {
    const dir = await dentroDe(proyecto, carpeta)
    await mkdir(dir, { recursive: true })
    const entradas = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile() && EXTENSION.test(e.name)).slice(0, 2000)
    const archivos: string[] = []
    const pesados: string[] = []
    let total = 0
    for (const e of entradas) {
      archivos.push(e.name)
      const tamano = (await stat(path.join(e.parentPath, e.name))).size
      total += tamano
      if (tamano > AVISO_PESO) pesados.push(e.name)
    }
    const aviso = pesados.length || total > AVISO_PESO
      ? `${pesados.map((n) => `«${n}» pesa más de 1 GB`).join('. ')}${pesados.length && total > AVISO_PESO ? '. ' : ''}${total > AVISO_PESO ? `La carpeta «${carpeta}» pesa ${peso(total)}` : ''}. Se usa igual.`
      : undefined
    return aviso ? { carpeta, archivos, aviso } : { carpeta, archivos }
  }))
}

export async function guardarDocumento(f: Flujo, base: string, { carpeta, nombre, datos }: { carpeta: unknown; nombre: unknown; datos: unknown }): Promise<Documentos> {
  if (typeof nombre !== 'string' || typeof datos !== 'string' || typeof carpeta !== 'string' || !carpetasPropias(f).includes(carpeta)) throw new Aviso('La petición no tiene el formato esperado.')
  // Un nombre de Windows no puede llevar estos signos, ni acabar en punto o espacio, ni ser el de un dispositivo.
  if (/[<>:"/\\|?*\p{Cc}]/u.test(nombre) || nombre.length > 150 || /^[.~]/.test(nombre) || /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(nombre)) throw new Aviso(`«${nombre.slice(0, 80)}» no sirve como nombre de archivo. Cámbialo y vuelve a añadirlo.`)
  if (!EXTENSION.test(nombre)) throw new Aviso(`«${nombre}» no se puede leer. Usa PDF, Word (.docx), PowerPoint (.pptx), Markdown, texto o CSV.`)
  const contenido = Buffer.from(datos, 'base64')
  const dir = await dentroDe(await carpetaDe(f, base), carpeta)
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, nombre), contenido, { flag: 'wx' }).catch((e: NodeJS.ErrnoException) => { throw e.code === 'EEXIST' ? new Aviso(`Ya hay un documento llamado «${nombre}».`) : e })
  return listarDocumentos(f, base)
}

const leerClaves = async (archivo: string) => parseEnv(await readFile(archivo, 'utf8').catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return ''; throw e }))

/** Las claves salen, por este orden, del sistema, del `.env` del proyecto y del `.env` de FlowSketch, que sirve para todos. */
async function entornoDe(carpeta: string, f: Flujo, base: NodeJS.ProcessEnv): Promise<NodeJS.ProcessEnv> {
  const presentes = Object.fromEntries(Object.entries(base).filter(([, v]) => v))
  const claves = { ...await leerClaves(path.join(RAIZ, '.env')), ...await leerClaves(path.join(carpeta, '.env')), ...presentes }
  return { ...claves, LANGSMITH_TRACING: String(f.langsmith), LANGCHAIN_TRACING_V2: String(f.langsmith) }
}

const usaGoogle = (f: Flujo) => f.nodos.some((n) => (n.tipo === 'herramienta' && n.config.servicio !== 'web') || (n.tipo === 'documentos' && usaDrive(separarOrigenes(String(n.config.origen)))))

/** Avisa antes de empezar si falta una clave, y dice dónde va. */
function revisarClaves(f: Flujo, entorno: NodeJS.ProcessEnv): void {
  const donde = `en el archivo ${path.join(RAIZ, '.env')}`
  for (const n of f.nodos.filter(usaIA)) {
    const { clave } = PROVEEDORES[n.config.proveedor as keyof typeof PROVEEDORES]
    if (clave && !entorno[clave]) throw new Aviso(`«${n.nombre}» necesita una clave de pago. Elige «Cursor», «Antigravity» o «Claude Code» como proveedor para usar tu suscripción, o pon ${clave}=tu-clave ${donde}.`)
  }
  if (usaGoogle(f) && !(entorno.GOOGLE_CLIENT_ID && entorno.GOOGLE_CLIENT_SECRET)) throw new Aviso(`Este flujo usa Google. La primera vez hay que crear un acceso en Google Cloud, y después sirve para todos tus flujos. La guía está en docs/google.md. Pon GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET ${donde}.`)
  if (f.langsmith && !entorno.LANGSMITH_API_KEY) throw new Aviso(`Registrar en LangSmith necesita una clave. Desmárcalo en «Ajustes del flujo» o pon LANGSMITH_API_KEY=tu-clave ${donde}.`)
}

const abiertas = new Map<string, ChildProcess>()

export type Avance = { hay: true; entrada: string; hilo: string; hechos: string[]; ultimo?: { id: string; nombre: string; resultado: string }; parado?: { id: string; nombre: string } } | { hay: false }
type Guardado = { hilo: string; entrada: string; flujo: string; estado: 'marcha' | 'interrumpida'; hechos: string[]; ultimo?: { id: string; nombre: string; resultado: string }; parado?: { id: string; nombre: string } }

const rutaAvance = (carpeta: string) => path.join(carpeta, '.ejecucion', 'avance.json')

async function leerGuardado(carpeta: string): Promise<Guardado | undefined> {
  try {
    const d = JSON.parse(await readFile(rutaAvance(carpeta), 'utf8')) as Guardado
    if (typeof d.hilo === 'string' && typeof d.entrada === 'string' && typeof d.flujo === 'string' && (d.estado === 'marcha' || d.estado === 'interrumpida') && Array.isArray(d.hechos)) return d
  } catch { /* No hay avance, o no se puede leer. */ }
}

async function escribirAvance(carpeta: string, dato: Guardado): Promise<void> {
  await mkdir(path.join(carpeta, '.ejecucion'), { recursive: true })
  await writeFile(rutaAvance(carpeta), `${JSON.stringify(dato)}\n`)
}

const copiaAvance = (dato: Guardado): Guardado => ({ ...dato, hechos: [...dato.hechos], ...(dato.ultimo ? { ultimo: { ...dato.ultimo } } : {}), ...(dato.parado ? { parado: { ...dato.parado } } : {}) })

export async function leerAvance(f: Flujo, base: string): Promise<Avance> {
  try {
    const carpeta = await carpetaDe(f, base)
    const d = await leerGuardado(carpeta)
    if (!d || d.flujo !== f.id) return { hay: false }
    const ultimo = d.ultimo && typeof d.ultimo.id === 'string' && typeof d.ultimo.nombre === 'string' && typeof d.ultimo.resultado === 'string' ? d.ultimo : undefined
    const parado = d.parado && typeof d.parado.id === 'string' && typeof d.parado.nombre === 'string' ? d.parado : undefined
    return { hay: true, entrada: d.entrada, hilo: d.hilo, hechos: d.hechos.filter((id) => typeof id === 'string'), ...(ultimo ? { ultimo } : {}), ...(parado ? { parado } : {}) }
  } catch {
    return { hay: false }
  }
}

export async function borrarAvance(f: Flujo, base: string): Promise<void> {
  try { await rm(path.join(await carpetaDe(f, base), '.ejecucion'), { recursive: true, force: true }) } catch { /* El proyecto aún no existe. */ }
}

export function responder(ejecucion: unknown, id: unknown, aprobado: unknown): void {
  const p = abiertas.get(String(ejecucion))
  if (!p?.connected || typeof id !== 'string') throw new Aviso('Esa ejecución ya terminó.')
  p.send({ tipo: 'responder', id, aprobado: aprobado === true })
}

/** Espera a que el programa termine. Si se cancela, le da unos segundos para cerrar lo suyo y después lo detiene. */
function esperar(p: ChildProcess, senal: AbortSignal): Promise<number | null> {
  return new Promise((listo, fallar) => {
    let plazo: NodeJS.Timeout | undefined
    const parar = () => {
      if (p.connected) p.send({ tipo: 'parar' }, () => {})
      plazo = setTimeout(() => void detener(p), p.connected ? 5000 : 0)
    }
    const alSalir = () => { p.kill() }
    process.once('exit', alSalir)
    if (senal.aborted) parar()
    else senal.addEventListener('abort', parar, { once: true })
    const soltar = () => { clearTimeout(plazo); process.off('exit', alSalir); senal.removeEventListener('abort', parar) }
    p.on('error', (e) => { soltar(); fallar(e) })
    p.on('close', (codigo) => { soltar(); listo(codigo) })
  })
}

async function conectarGoogle(carpeta: string, env: NodeJS.ProcessEnv, args: string[], senal: AbortSignal, emitir: (s: Suceso) => void): Promise<void> {
  const p = spawn(process.execPath, [...args, 'src/google-login.ts'], { cwd: carpeta, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  let errores = ''
  createInterface({ input: p.stdout! }).on('line', (l) => { if (l.startsWith('https://accounts.google.com/')) emitir({ tipo: 'google', url: l.trim() }) })
  p.stderr!.setEncoding('utf8').on('data', (t: string) => { errores += t })
  const codigo = await esperar(p, senal)
  senal.throwIfAborted()
  if (codigo !== 0) throw new Aviso(paraElEditor(errores.trim()) || 'No se conectó la cuenta de Google.')
}

/** En el editor no hay terminal: los avisos no deben pedir una orden. */
const paraElEditor = (t: string) => t.replace(/(Vuelve a ejecutar|Ejecuta|ejecuta):? npm run google/g, (_, v: string) => (v[0] === 'e' ? 'conecta otra vez tu cuenta' : 'Conecta otra vez tu cuenta')).replace(/npm run google/g, 'la conexión')
const pideGoogle = (t: string) => t.includes('npm run google')

export async function ejecutarProyecto(f: Flujo, base: string, { entrada, reconectar, continuar }: { entrada: string; reconectar: boolean; continuar?: boolean }, emitir: (s: Suceso) => void, senal: AbortSignal, { args = [], entorno: externo = process.env }: Programa = {}): Promise<void> {
  const carpeta = await carpetaDe(f, base)
  if (!existsSync(path.join(carpeta, 'src', 'editor.ts'))) throw new Aviso('Este código es de una versión anterior de FlowSketch y no se puede ejecutar desde aquí. Vuelve a crearlo.')
  const env = await entornoDe(carpeta, f, externo)
  revisarClaves(f, env)
  if (usaGoogle(f) && (reconectar || !existsSync(path.join(carpeta, '.credenciales', 'google.json')))) await conectarGoogle(carpeta, env, args, senal, emitir)
  senal.throwIfAborted()

  const previo = continuar ? await leerGuardado(carpeta) : undefined
  const sigue = !!(previo && previo.flujo === f.id)
  if (!sigue) await rm(path.join(carpeta, '.ejecucion'), { recursive: true, force: true })
  const avance: Guardado = sigue ? { ...previo!, estado: 'marcha' } : { hilo: crypto.randomUUID(), entrada, flujo: f.id, estado: 'marcha', hechos: [] }
  await escribirAvance(carpeta, avance)

  const p = spawn(process.execPath, [...args, 'src/editor.ts'], { cwd: carpeta, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] })
  const ejecucion = crypto.randomUUID()
  abiertas.set(ejecucion, p)
  let acabo = false
  let termino = false
  let google = false
  let colaAvance = Promise.resolve()
  const guardarAvance = () => {
    const copia = copiaAvance(avance)
    colaAvance = colaAvance.then(() => escribirAvance(carpeta, copia)).catch((error) => { console.error('No se pudo guardar el avance:', error) })
  }
  const avisar = (texto: string) => { google ||= pideGoogle(texto); emitir({ tipo: 'aviso', texto: paraElEditor(texto) }) }
  // Lo que el flujo cuenta en la terminal. Los errores que no son un aviso solo interesan a quien programa.
  createInterface({ input: p.stdout! }).on('line', (l) => { if (l.trim()) avisar(l) })
  createInterface({ input: p.stderr! }).on('line', (l) => { if (/^Aviso: /.test(l)) avisar(l); else if (l.trim()) console.error(l) })
  p.on('message', (m: Suceso) => {
    if (m.tipo === 'nodo') {
      const id = m.id.replace(/^paso_/, '')
      if (m.estado === 'termina') {
        if (!avance.hechos.includes(id)) avance.hechos.push(id)
        avance.ultimo = { id, nombre: m.nombre || f.nodos.find((n) => n.id === id)?.nombre || id, resultado: m.resultado ?? '' }
        delete avance.parado
        guardarAvance()
      } else if (m.estado === 'empieza' || m.estado === 'falla' || m.estado === 'espera') {
        avance.parado = { id, nombre: m.nombre || f.nodos.find((n) => n.id === id)?.nombre || id }
        guardarAvance()
      }
      emitir({ ...m, id, ...('hacia' in m ? { hacia: m.hacia?.map((h) => h.replace(/^paso_/, '')) } : {}) } as Suceso)
    }
    else if (m.tipo === 'fin') { acabo = true; termino = true; emitir({ ...m, carpeta }) }
    else if (m.tipo === 'error') { acabo = true; emitir({ ...m, mensaje: paraElEditor(m.mensaje), google: google || pideGoogle(m.mensaje) }) }
    else emitir(m)
  })
  emitir({ tipo: 'abierta', ejecucion })
  p.send({ tipo: 'empezar', entrada: avance.entrada, hilo: avance.hilo, continuar: sigue }, () => {})
  try {
    await esperar(p, senal)
  } finally {
    abiertas.delete(ejecucion)
    await colaAvance
    if (termino) await rm(path.join(carpeta, '.ejecucion'), { recursive: true, force: true }).catch(() => {})
    else await escribirAvance(carpeta, { ...copiaAvance(avance), estado: 'interrumpida' }).catch(() => {})
  }
  if (!acabo && !senal.aborted) emitir({ tipo: 'error', mensaje: 'El flujo se cerró antes de terminar. El detalle está en la terminal de FlowSketch.' })
}
