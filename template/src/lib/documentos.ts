import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { textoDePdf } from './pdf.ts'

export type Fragmento = { archivo: string; texto: string }

const RAIZ = path.resolve(import.meta.dirname, '../..')

const palabras = (t: string) =>
  (t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((p) => p.length > 1 && !VACIAS.has(p))
const VACIAS = new Set('de la el los las un una unos unas en con por para que se su sus al del es son lo como mas no si ya le les me mi tu te and the of to in is are for on with what cual cuales quien donde cuando'.split(' '))

/** La palabra con su posible singular y plural. Alguna forma no existe en español, y entonces no encuentra nada. */
const formas = (p: string) =>
  new Set([p, `${p}s`, `${p}es`, p.replace(/z$/, 'ces'), p.replace(/ces$/, 'z'), p.replace(/(?<=...)s$/, ''), p.replace(/(?<=...)es$/, '')])

export function trocear(texto: string, max = 1200): string[] {
  const trozos: string[] = []
  let actual = ''
  for (const parrafo of texto.split(/\n\s*\n/).flatMap((p) => p.trim().match(new RegExp(`[\\s\\S]{1,${max}}(?=\\s|$)|[\\s\\S]{1,${max}}`, 'g')) ?? [])) {
    if (actual && actual.length + parrafo.length > max) { trozos.push(actual); actual = '' }
    actual += (actual ? '\n\n' : '') + parrafo.trim()
  }
  if (actual) trozos.push(actual)
  return trozos
}

type Leido = { tamano: number; modificado: number; cambiado: number; texto: string }

async function leerIndice(ruta: string): Promise<{ guardado: string; indice: Record<string, Leido | undefined> }> {
  const guardado = await readFile(ruta, 'utf8').catch(() => '')
  try {
    return { guardado, indice: JSON.parse(guardado) ?? {} }
  } catch {
    return { guardado, indice: {} } // No existe o está dañado: se vuelve a crear.
  }
}

/** Escribe aparte y renombra, para que nadie encuentre un índice a medias. Sin índice todo funciona, solo que más lento. */
async function guardarIndice(ruta: string, contenido: string): Promise<void> {
  const temporal = `${ruta}.${randomUUID()}`
  try {
    await mkdir(path.dirname(ruta), { recursive: true })
    await writeFile(temporal, contenido)
    await rename(temporal, ruta)
  } catch (error) {
    await rm(temporal, { force: true }).catch(() => {})
    console.warn(`Aviso: no pude guardar el índice de documentos: ${error instanceof Error ? error.message : error}`)
  }
}

async function leerCarpeta(carpeta: string): Promise<Fragmento[]> {
  const base = path.resolve(RAIZ, carpeta)
  if (!base.startsWith(RAIZ + path.sep)) throw new Error('La carpeta de documentos debe estar dentro del proyecto.')
  const nombre = createHash('sha256').update(path.relative(RAIZ, base)).digest('hex').slice(0, 16)
  const rutaIndice = path.join(RAIZ, '.indice', `${nombre}.json`)
  const entradas = await readdir(base, { recursive: true, withFileTypes: true }).catch(async (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error
    await rm(rutaIndice, { force: true })
    throw new Error(`No existe la carpeta «${carpeta}». Créala y pon ahí tus documentos.`)
  })
  const { guardado, indice } = await leerIndice(rutaIndice)
  const nuevo: Record<string, Leido> = {}
  for (const e of entradas) {
    if (!e.isFile() || !/\.(pdf|md|markdown|txt)$/i.test(e.name)) continue
    const ruta = path.join(e.parentPath, e.name)
    const archivo = path.relative(base, ruta).replaceAll('\\', '/')
    try {
      // `ctime` cambia con el contenido aunque se conserven el tamaño y la fecha de modificación.
      const { size: tamano, mtimeMs: modificado, ctimeMs: cambiado } = await stat(ruta)
      const previo = indice[archivo]
      const vale = previo?.tamano === tamano && previo.modificado === modificado && previo.cambiado === cambiado && typeof previo.texto === 'string'
      const texto = vale ? previo.texto : await leerTexto(ruta)
      nuevo[archivo] = { tamano, modificado, cambiado, texto }
      if (!texto.trim()) console.warn(`Aviso: «${archivo}» no tiene texto que leer. Si es un PDF escaneado, pásale antes un OCR.`)
    } catch (error) {
      // No entra en el índice, así que se intentará de nuevo la próxima vez.
      console.warn(`Aviso: no pude leer «${archivo}»: ${error instanceof Error ? error.message : error}`)
    }
  }
  const contenido = JSON.stringify(nuevo)
  if (contenido !== guardado) await guardarIndice(rutaIndice, contenido)
  return Object.entries(nuevo).flatMap(([archivo, { texto }]) => trocear(texto).map((t) => ({ archivo, texto: t })))
}

async function leerTexto(ruta: string): Promise<string> {
  const datos = await readFile(ruta)
  return /\.pdf$/i.test(ruta) ? textoDePdf(datos) : descifrar(datos)
}

/** El Bloc de notas y otros programas de Windows no siempre guardan en UTF-8. */
export function descifrar(datos: Uint8Array): string {
  if (datos[0] === 0xff && datos[1] === 0xfe) return new TextDecoder('utf-16le').decode(datos)
  if (datos[0] === 0xfe && datos[1] === 0xff) return new TextDecoder('utf-16be').decode(datos)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(datos)
  } catch {
    return new TextDecoder('windows-1252').decode(datos)
  }
}

/** BM25: puntúa más las palabras poco frecuentes y no premia los fragmentos largos. */
export function buscarPorPalabras(fragmentos: Fragmento[], consulta: string, maximo: number): Fragmento[] {
  // Cada fragmento se cuenta una sola vez: una pregunta larga no puede dejar parado el programa.
  const docs = fragmentos.map((f) => {
    const todas = palabras(f.texto)
    const veces = new Map<string, number>()
    for (const p of todas) veces.set(p, (veces.get(p) ?? 0) + 1)
    return { largo: todas.length, veces }
  })
  const cuenta = (d: (typeof docs)[number], t: Set<string>) => { let n = 0; for (const p of t) n += d.veces.get(p) ?? 0; return n }
  const media = docs.reduce((s, d) => s + d.largo, 0) / (docs.length || 1)
  const terminos = [...new Set(palabras(consulta))].map((p) => {
    const t = formas(p)
    const n = docs.filter((d) => cuenta(d, t)).length
    return { t, idf: Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)) }
  })
  return docs
    .map((d, i) => ({
      i,
      puntos: terminos.reduce((s, { t, idf }) => {
        const f = cuenta(d, t)
        return s + (idf * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.largo) / media))
      }, 0),
    }))
    .filter((r) => r.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos)
    .slice(0, maximo)
    .map((r) => fragmentos[r.i]!)
}

// De uno en uno: si dos nodos usan la misma carpeta, el segundo aprovecha lo que leyó el primero.
let turno: Promise<unknown> = Promise.resolve()

export async function buscarDocumentos(origenes: string[], consulta: string, maximo: number): Promise<string> {
  const lectura = turno.then(async () => { const todo: Fragmento[] = []; for (const o of origenes) todo.push(...(await leerCarpeta(o))); return todo })
  turno = lectura.catch(() => {})
  return buscarPorPalabras(await lectura, consulta, maximo).map((f) => `[${f.archivo}]\n${f.texto}`).join('\n\n---\n\n')
}
