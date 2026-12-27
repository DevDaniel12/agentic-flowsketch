import { createHash } from 'node:crypto'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { extractText, getDocumentProxy } from 'unpdf'

export type Fragmento = { archivo: string; texto: string }
export type Vectores = { embedDocuments(textos: string[]): Promise<number[][]>; embedQuery(texto: string): Promise<number[]> }

const RAIZ = path.resolve(import.meta.dirname, '../..')

const palabras = (t: string) =>
  (t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter((p) => p.length > 1 && !VACIAS.has(p))
    .map((p) => (p.length > 4 ? p.replace(/(es|s)$/, '') : p))
const VACIAS = new Set('de la el los las un una unos unas en con por para que se su sus al del es son lo como mas no si ya le les me mi tu te and the of to in is are for on with what cual cuales quien donde cuando'.split(' '))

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

async function leerCarpeta(carpeta: string): Promise<Fragmento[]> {
  const base = path.resolve(RAIZ, carpeta)
  if (!base.startsWith(RAIZ + path.sep)) throw new Error('La carpeta de documentos debe estar dentro del proyecto.')
  const entradas = await readdir(base, { recursive: true, withFileTypes: true }).catch(() => {
    throw new Error(`No existe la carpeta «${carpeta}». Créala y pon ahí tus documentos.`)
  })
  const fragmentos: Fragmento[] = []
  for (const e of entradas) {
    if (!e.isFile() || !/\.(pdf|md|markdown|txt)$/i.test(e.name)) continue
    const ruta = path.join(e.parentPath, e.name)
    const archivo = path.relative(base, ruta).replaceAll('\\', '/')
    try {
      const datos = await readFile(ruta)
      const texto = /\.pdf$/i.test(e.name)
        ? (await extractText(await getDocumentProxy(new Uint8Array(datos)), { mergePages: true })).text
        : datos.toString('utf8')
      if (!texto.trim()) console.warn(`Aviso: «${archivo}» no tiene texto que leer. Si es un PDF escaneado, pásale antes un OCR.`)
      fragmentos.push(...trocear(texto).map((t) => ({ archivo, texto: t })))
    } catch (error) {
      console.warn(`Aviso: no pude leer «${archivo}»: ${error instanceof Error ? error.message : error}`)
    }
  }
  return fragmentos
}

/** BM25: puntúa más las palabras poco frecuentes y no premia los fragmentos largos. */
export function buscarPorPalabras(fragmentos: Fragmento[], consulta: string, maximo: number): Fragmento[] {
  const docs = fragmentos.map((f) => palabras(f.texto))
  const media = docs.reduce((s, d) => s + d.length, 0) / (docs.length || 1)
  const terminos = [...new Set(palabras(consulta))].map((t) => {
    const n = docs.filter((d) => d.includes(t)).length
    return { t, idf: Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)) }
  })
  return docs
    .map((d, i) => ({
      i,
      puntos: terminos.reduce((s, { t, idf }) => {
        const f = d.filter((x) => x === t).length
        return s + (idf * f * 2.2) / (f + 1.2 * (0.25 + (0.75 * d.length) / media))
      }, 0),
    }))
    .filter((r) => r.puntos > 0)
    .sort((a, b) => b.puntos - a.puntos)
    .slice(0, maximo)
    .map((r) => fragmentos[r.i]!)
}

async function buscarPorSignificado(fragmentos: Fragmento[], consulta: string, maximo: number, vectores: Vectores): Promise<Fragmento[]> {
  // Guarda los vectores ya calculados para no pagar dos veces por el mismo texto.
  const archivo = path.join(RAIZ, '.indice', 'vectores.json')
  const guardados: Record<string, number[]> = await readFile(archivo, 'utf8').then(JSON.parse).catch(() => ({}))
  const clave = (t: string) => createHash('sha256').update(t).digest('hex')
  const nuevos = fragmentos.filter((f) => !guardados[clave(f.texto)])
  if (nuevos.length) {
    const calculados = await vectores.embedDocuments(nuevos.map((f) => f.texto))
    nuevos.forEach((f, i) => { guardados[clave(f.texto)] = calculados[i]! })
    await mkdir(path.dirname(archivo), { recursive: true })
    await writeFile(archivo, JSON.stringify(guardados))
  }
  const q = await vectores.embedQuery(consulta)
  const punto = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0)
  const coseno = (a: number[], b: number[]) => punto(a, b) / Math.sqrt(punto(a, a) * punto(b, b))
  return fragmentos
    .map((f) => ({ f, puntos: coseno(guardados[clave(f.texto)]!, q) }))
    .sort((a, b) => b.puntos - a.puntos)
    .slice(0, maximo)
    .map((r) => r.f)
}

export async function buscarDocumentos(carpeta: string, consulta: string, maximo: number, vectores?: Vectores): Promise<string> {
  const fragmentos = await leerCarpeta(carpeta)
  if (!fragmentos.length) return ''
  const hallados = vectores ? await buscarPorSignificado(fragmentos, consulta, maximo, vectores) : buscarPorPalabras(fragmentos, consulta, maximo)
  return hallados.map((f) => `[${f.archivo}]\n${f.texto}`).join('\n\n---\n\n')
}
