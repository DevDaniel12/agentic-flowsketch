// Comprueba y guarda los proyectos creados sin pisar cambios hechos a mano.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Aviso, nombreArchivo, type Flujo } from '../shared/flujo.ts'
import { RAIZ } from './codigo.ts'

const huella = (t: string | Buffer) => createHash('sha256').update(t).digest('hex')
type Registro = { flujo: string; archivos: Record<string, string> }
const REGISTRO = '.flowsketch.json'

/** Escribe el archivo entero o deja el anterior como estaba. */
export async function escribirEntero(destino: string, texto: string): Promise<void> {
  const temporal = `${destino}.${randomUUID()}.tmp`
  try {
    await writeFile(temporal, texto)
    await rename(temporal, destino)
  } catch (error) {
    await rm(temporal, { force: true }).catch(() => {})
    throw error
  }
}

async function escribir(base: string, archivos: Record<string, string>): Promise<void> {
  for (const [ruta, texto] of Object.entries(archivos)) {
    await mkdir(path.dirname(path.join(base, ruta)), { recursive: true })
    await escribirEntero(path.join(base, ruta), texto)
  }
}

/** Comprueba los tipos del proyecto sin instalarlo: usa las dependencias de FlowSketch. Devuelve los errores. */
export async function comprobar(archivos: Record<string, string>): Promise<string> {
  await mkdir(path.join(RAIZ, '.cache'), { recursive: true })
  const dir = await mkdtemp(path.join(RAIZ, '.cache', 'revision-'))
  try {
    await escribir(dir, archivos)
    return await new Promise<string>((resolver, fallar) => {
      execFile(process.execPath, [path.join(RAIZ, 'node_modules/typescript/bin/tsc'), '-p', dir], { cwd: dir, timeout: 90_000, maxBuffer: 5_000_000 }, (error, salida, errores) => {
        if (!error) resolver('')
        else if (/error TS\d+/.test(salida)) resolver(salida.trim())
        else fallar(new Error(`No se pudo comprobar el código: ${salida}${errores}${error.message}`))
      })
    })
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch((error: unknown) => console.error('No se pudo borrar una carpeta temporal:', error))
  }
}

const noExiste = (e: NodeJS.ErrnoException) => {
  if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null
  throw e
}

/** Un enlace o una unión de Windows puede llevar una ruta fuera del proyecto. */
export async function sinEnlaces(carpeta: string, ruta: string): Promise<void> {
  let actual = carpeta
  for (const parte of ['', ...ruta.split('/')]) {
    actual = path.join(actual, parte)
    const info = await lstat(actual).catch(noExiste)
    if (!info) return
    if (info.isSymbolicLink()) throw new Aviso(`${actual} es un enlace a otra carpeta. Bórralo o cambia el nombre del flujo.`)
  }
}

// Solo rutas como las que crea FlowSketch: sin «..», sin unidad, sin barras invertidas y sin puntos o espacios finales.
const RUTA = /^\.?[\w-]+(\.[\w-]+)*(\/\.?[\w-]+(\.[\w-]+)*)*$/
// Lo que es de la persona, o de otros programas, nunca lo escribe FlowSketch: un registro que lo incluya es falso.
const AJENA = /(^|\/)(\.env(?!\.example$)[^/]*|\.credenciales|\.ejecucion|\.git|\.respaldo|node_modules)(\/|$)/i

/** Lee el registro de lo que FlowSketch escribió. Puede venir de otra persona: no se confía en sus rutas. */
async function leerRegistro(carpeta: string, f: Flujo): Promise<Registro> {
  if (!existsSync(carpeta)) return { flujo: f.id, archivos: {} }
  const texto = await readFile(path.join(carpeta, REGISTRO), 'utf8').catch(noExiste)
  if (texto === null) {
    const vacia = (await readdir(carpeta).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOTDIR') return ['no es una carpeta']; throw e })).length === 0
    if (vacia) return { flujo: f.id, archivos: {} }
    throw new Aviso(`La carpeta ${carpeta} ya existe y no la creó FlowSketch. Cambia el nombre del flujo.`)
  }
  let r: Partial<Registro> | null = null
  try { r = JSON.parse(texto) } catch { /* se avisa abajo */ }
  if (typeof r?.flujo !== 'string' || !r.archivos || typeof r.archivos !== 'object' ||
    !Object.entries(r.archivos).every(([ruta, h]) => RUTA.test(ruta) && !AJENA.test(ruta) && typeof h === 'string')) {
    throw new Aviso(`El archivo ${path.join(carpeta, REGISTRO)} está dañado. Cambia el nombre del flujo o aparta esa carpeta.`)
  }
  if (r.flujo !== f.id) throw new Aviso('Otro flujo ya usa ese nombre. Cambia el nombre de este.')
  return { flujo: r.flujo, archivos: r.archivos }
}

/** Dónde vive el proyecto: la carpeta elegida, o la del nombre dentro de FlowSketch. */
export const rutaProyecto = (f: Flujo, base: string) => f.carpeta ? f.carpeta : path.join(base, nombreArchivo(f.nombre))

/** La carpeta de un proyecto ya creado, si es la de este flujo. */
export async function carpetaDe(f: Flujo, base: string): Promise<string> {
  const carpeta = rutaProyecto(f, base)
  await sinEnlaces(carpeta, REGISTRO)
  if (!nombreArchivo(f.nombre) || !existsSync(path.join(carpeta, REGISTRO))) throw new Aviso('Este flujo todavía no tiene código. Créalo primero.')
  await leerRegistro(carpeta, f)
  return carpeta
}

/** Los archivos que no están como los dejó FlowSketch ni como los va a dejar: alguien los editó. No escribe nada. */
export async function buscarCambios(f: Flujo, archivos: Record<string, string>, base = path.join(RAIZ, 'proyectos')): Promise<{ carpeta: string; anterior: Registro; cambiados: string[] }> {
  const carpeta = rutaProyecto(f, base)
  await sinEnlaces(carpeta, REGISTRO)
  await sinEnlaces(carpeta, '.respaldo')
  const anterior = await leerRegistro(carpeta, f)
  const nuevas = Object.fromEntries(Object.entries(archivos).map(([r, t]) => [r, huella(t)]))
  const cambiados: string[] = []
  for (const ruta of new Set([...Object.keys(anterior.archivos), ...Object.keys(archivos)])) {
    await sinEnlaces(carpeta, ruta)
    const actual = await readFile(path.join(carpeta, ruta)).catch(noExiste)
    if (!actual) continue
    if (![anterior.archivos, nuevas].some((h) => Object.hasOwn(h, ruta) && h[ruta] === huella(actual))) cambiados.push(ruta)
  }
  return { carpeta, anterior, cambiados }
}

/** `respaldo` es la carpeta con la copia de lo que se editó a mano, si había algo. */
export type Guardado = { carpeta: string; respaldo?: string } | { cambiados: string[] }

/** Si `senal` ya está cancelada cuando toca escribir, lanza un error y no cambia nada. */
export async function guardarProyecto(f: Flujo, archivos: Record<string, string>, confirmar: boolean, base = path.join(RAIZ, 'proyectos'), senal?: AbortSignal): Promise<Guardado> {
  const { carpeta, anterior, cambiados } = await buscarCambios(f, archivos, base)
  if (cambiados.length && !confirmar) return { cambiados }

  senal?.throwIfAborted()
  // El registro se guarda antes y después: si algo falla a mitad, el nombre no queda bloqueado y se sabe qué se escribió.
  const registro: Registro = { flujo: f.id, archivos: { ...anterior.archivos } }
  const anotar = () => escribirEntero(path.join(carpeta, REGISTRO), `${JSON.stringify(registro, null, 2)}\n`)
  await mkdir(carpeta, { recursive: true })
  await anotar()
  const respaldo = path.join(carpeta, '.respaldo', new Date().toISOString().replace(/[:.]/g, '-'))
  try {
    for (const ruta of cambiados) {
      await mkdir(path.dirname(path.join(respaldo, ruta)), { recursive: true })
      await copyFile(path.join(carpeta, ruta), path.join(respaldo, ruta))
    }
    for (const ruta of Object.keys(anterior.archivos)) {
      if (Object.hasOwn(archivos, ruta)) continue
      await rm(path.join(carpeta, ruta), { force: true })
      delete registro.archivos[ruta]
    }
    for (const [ruta, texto] of Object.entries(archivos)) {
      await escribir(carpeta, { [ruta]: texto })
      registro.archivos[ruta] = huella(texto)
    }
  } catch (error) {
    await anotar().catch((otro: unknown) => console.error('Tampoco se pudo guardar el registro del proyecto:', otro))
    throw error
  }
  await anotar()
  const distinto = Object.entries(archivos).some(([ruta, texto]) => anterior.archivos[ruta] !== huella(texto))
  if (distinto) await rm(path.join(carpeta, '.ejecucion'), { recursive: true, force: true }).catch(() => {})
  return { carpeta, ...(cambiados.length ? { respaldo } : {}) }
}
