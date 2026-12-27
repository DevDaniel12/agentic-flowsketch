// Comprueba y guarda los proyectos creados sin pisar cambios hechos a mano.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Aviso, nombreArchivo, type Flujo } from '../shared/flujo.ts'
import { RAIZ } from './codigo.ts'

const huella = (t: string | Buffer) => createHash('sha256').update(t).digest('hex')
type Registro = { flujo: string; archivos: Record<string, string> }

async function escribir(base: string, archivos: Record<string, string>): Promise<void> {
  for (const [ruta, texto] of Object.entries(archivos)) {
    await mkdir(path.dirname(path.join(base, ruta)), { recursive: true })
    await writeFile(path.join(base, ruta), texto)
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
    await rm(dir, { recursive: true, force: true })
  }
}

export type Guardado = { carpeta: string } | { cambiados: string[] }

export async function guardarProyecto(f: Flujo, archivos: Record<string, string>, confirmar: boolean, base = path.join(RAIZ, 'proyectos')): Promise<Guardado> {
  const carpeta = path.join(base, nombreArchivo(f.nombre))
  const rutaRegistro = path.join(carpeta, '.flowsketch.json')
  let anterior: Registro = { flujo: f.id, archivos: {} }
  if (existsSync(carpeta)) {
    if (!existsSync(rutaRegistro)) throw new Aviso(`La carpeta ${carpeta} ya existe y no la creó FlowSketch. Cambia el nombre del flujo.`)
    anterior = JSON.parse(await readFile(rutaRegistro, 'utf8')) as Registro
    if (anterior.flujo !== f.id) throw new Aviso('Otro flujo ya usa ese nombre. Cambia el nombre de este.')
  }
  const cambiados: string[] = []
  for (const ruta of new Set([...Object.keys(anterior.archivos), ...Object.keys(archivos)])) {
    const actual = await readFile(path.join(carpeta, ruta)).catch(() => null)
    if (actual && huella(actual) !== anterior.archivos[ruta] && huella(actual) !== huella(archivos[ruta] ?? '')) cambiados.push(ruta)
  }
  if (cambiados.length && !confirmar) return { cambiados }
  const respaldo = path.join(carpeta, '.respaldo', new Date().toISOString().replace(/[:.]/g, '-'))
  for (const ruta of cambiados) {
    await mkdir(path.dirname(path.join(respaldo, ruta)), { recursive: true })
    await copyFile(path.join(carpeta, ruta), path.join(respaldo, ruta))
  }
  for (const ruta of Object.keys(anterior.archivos)) if (!(ruta in archivos)) await rm(path.join(carpeta, ruta), { force: true })
  await escribir(carpeta, archivos)
  const registro: Registro = { flujo: f.id, archivos: Object.fromEntries(Object.entries(archivos).map(([r, t]) => [r, huella(t)])) }
  await writeFile(rutaRegistro, `${JSON.stringify(registro, null, 2)}\n`)
  return { carpeta }
}
