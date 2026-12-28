// Saca el texto de un documento de Word (.docx) o una presentación de PowerPoint (.pptx). Los dos son un ZIP con XML dentro.
import zlib from 'node:zlib'
import { entidades } from './html.ts'

/** Lo que puede ocupar un archivo al descomprimirlo, como mucho: uno hecho a mala idea crece miles de veces. */
export const LIMITES_OFFICE = { descomprimido: 100_000_000 }

const DANADO = 'está dañado'

/** Abre un ZIP. Cada archivo de dentro se descomprime solo si se pide. */
function abrirZip(datos: Buffer): { nombres: string[]; tiene: (nombre: string) => boolean; leer: (nombre: string) => string } {
  // El índice está al final, detrás de los archivos, y solo lo sigue un comentario de hasta 65 535 bytes.
  const desde = Math.max(0, datos.length - 65_557)
  const cola = datos.subarray(desde).lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  if (cola < 0) throw new Error(DANADO)
  const entradas = new Map<string, { cifrado: boolean; metodo: number; tamano: number; inicio: number }>()
  try {
    const cuantas = datos.readUInt16LE(desde + cola + 10)
    let i = datos.readUInt32LE(desde + cola + 16)
    for (let n = 0; n < cuantas; n++) {
      if (datos.readUInt32LE(i) !== 0x02014b50) throw new Error(DANADO)
      const largo = datos.readUInt16LE(i + 28)
      entradas.set(datos.toString('utf8', i + 46, i + 46 + largo), { cifrado: (datos.readUInt16LE(i + 8) & 1) === 1, metodo: datos.readUInt16LE(i + 10), tamano: datos.readUInt32LE(i + 20), inicio: datos.readUInt32LE(i + 42) })
      i += 46 + largo + datos.readUInt16LE(i + 30) + datos.readUInt16LE(i + 32)
    }
  } catch {
    throw new Error(DANADO) // El índice apunta fuera del archivo.
  }
  let queda = LIMITES_OFFICE.descomprimido
  const leer = (nombre: string) => {
    const e = entradas.get(nombre)!
    if (e.cifrado) throw new Error('tiene contraseña')
    let contenido: Buffer
    try {
      if (datos.readUInt32LE(e.inicio) !== 0x04034b50) throw new Error(DANADO)
      const inicio = e.inicio + 30 + datos.readUInt16LE(e.inicio + 26) + datos.readUInt16LE(e.inicio + 28)
      const guardado = datos.subarray(inicio, inicio + e.tamano)
      if (guardado.length !== e.tamano || (e.metodo !== 0 && e.metodo !== 8)) throw new Error(DANADO)
      contenido = e.metodo === 0 ? guardado : zlib.inflateRawSync(guardado, { maxOutputLength: Math.max(1, queda) })
    } catch (error) {
      throw new Error((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? 'es demasiado grande al descomprimirlo' : DANADO)
    }
    if ((queda -= contenido.length) < 0) throw new Error('es demasiado grande al descomprimirlo')
    return contenido.toString('utf8')
  }
  return { nombres: [...entradas.keys()], tiene: (nombre) => entradas.has(nombre), leer }
}

// `Fallback` repite un cuadro de texto para programas antiguos, `moveFrom` es texto que se movió a otro sitio,
// `pPr` son ajustes del párrafo (sus `tab` no son tabuladores) y `fld` es el número de la diapositiva o la fecha.
const SALTAR = new Set(['Fallback', 'moveFrom', 'del', 'pPr', 'fld'])

/** El texto de un XML de Office. Lo recorre una sola vez. Una fila de tabla queda en una línea, con «|» entre celdas. */
function textoDeXml(xml: string): string {
  let salida: string[] = []
  let fuera: string[] = []
  let celdas = 0
  let saltando = ''
  let anidados = 0
  let enTexto = false
  for (const [todo, etiqueta] of xml.matchAll(/<([^<>]*)>|[^<]+/g)) {
    if (etiqueta === undefined) {
      if (enTexto && !saltando) salida.push(todo)
      continue
    }
    const cierra = etiqueta.startsWith('/')
    const vacia = etiqueta.endsWith('/')
    const nombre = /^\/?(?:[\w.-]+:)?([\w.-]+)/.exec(etiqueta)?.[1] ?? ''
    if (saltando) {
      if (nombre === saltando && !vacia && (anidados += cierra ? -1 : 1) === 0) saltando = ''
    } else if (SALTAR.has(nombre)) {
      if (!cierra && !vacia) { saltando = nombre; anidados = 1 }
    } else if (nombre === 't') enTexto = !cierra && !vacia
    else if (nombre === 'tab' && !cierra) salida.push('\t')
    else if ((nombre === 'br' || nombre === 'cr') && !cierra) salida.push('\n')
    else if (nombre === 'noBreakHyphen' && !cierra) salida.push('-')
    else if (nombre === 'p' && cierra) salida.push('\n\n')
    else if (nombre === 'tc' && !vacia) {
      // Una tabla dentro de una celda se queda en esa celda.
      if (!cierra && celdas++ === 0) { fuera = salida; salida = [] }
      else if (cierra && celdas > 0 && --celdas === 0) { fuera.push(salida.join('').replace(/\s+/g, ' ').trim(), ' | '); salida = fuera }
    } else if (nombre === 'tr' && cierra && !celdas) { if (salida.at(-1) === ' | ') salida.pop(); salida.push('\n') }
    else if (nombre === 'tbl' && cierra) salida.push('\n\n')
  }
  if (celdas) salida = [...fuera, ...salida]
  return entidades(salida.join('')).split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** El texto de un .docx o un .pptx, en el orden en que se lee. */
export function textoDeOffice(recibido: Uint8Array): string {
  const datos = Buffer.from(recibido.buffer, recibido.byteOffset, recibido.byteLength)
  // Con contraseña, Office no guarda un ZIP, sino el mismo contenedor que usaban los .doc y .ppt.
  if (datos.subarray(0, 4).toString('hex') === 'd0cf11e0') throw new Error('tiene contraseña o es de un formato antiguo de Office. Guárdalo sin contraseña como .docx o .pptx')
  const { nombres, tiene, leer } = abrirZip(datos)

  const documento = nombres.find((n) => /^word\/document\d*\.xml$/i.test(n))
  if (documento) return [documento, ...nombres.filter((n) => /^word\/(foot|end)notes\.xml$/i.test(n))].map((n) => textoDeXml(leer(n))).filter(Boolean).join('\n\n')

  const numero = (n: string) => Number(/(\d+)\.xml$/i.exec(n)![1])
  const diapositivas = nombres.filter((n) => /^ppt\/slides\/slide\d+\.xml$/i.test(n)).sort((a, b) => numero(a) - numero(b))
  if (!diapositivas.length) throw new Error('no es un documento de Word ni una presentación de PowerPoint')
  return diapositivas.map((n, i) => {
    const relaciones = n.replace(/([^/]+)$/, '_rels/$1.rels')
    const notas = tiene(relaciones) ? /notesSlides\/(notesSlide\d+\.xml)/i.exec(leer(relaciones))?.[1] : undefined
    const rutaNotas = `ppt/notesSlides/${notas}`
    const textoNotas = notas && tiene(rutaNotas) ? textoDeXml(leer(rutaNotas)) : ''
    const texto = [textoDeXml(leer(n)), textoNotas && `Notas: ${textoNotas}`].filter(Boolean).join('\n\n')
    return texto && `Diapositiva ${i + 1}:\n${texto}`
  }).filter(Boolean).join('\n\n')
}
