// Prepara lo que entrega cada nodo Fin y lo guarda en la carpeta «resultados» cuando es un archivo.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { crc32 } from 'node:zlib'
import { leerCsv, leerMarkdown, sinValla, type Entrega, type Formato, type Trozo } from '../../../shared/salida.ts'
import { resultados, type Estado } from './estado.ts'

export const CARPETA = path.resolve(import.meta.dirname, '../../resultados')

/** Un .zip sin comprimir, que es lo que son por dentro los archivos de Word y Excel. */
function zip(archivos: Record<string, string>): Buffer {
  const cuerpos: Buffer[] = []
  const indice: Buffer[] = []
  let lugar = 0
  for (const [ruta, texto] of Object.entries(archivos)) {
    const nombre = Buffer.from(ruta)
    const datos = Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${texto}`)
    // Versión, opciones, método, hora, fecha, suma de control, tamaños y largo del nombre.
    const ficha = Buffer.alloc(26)
    ficha.writeUInt16LE(20, 0)
    ficha.writeUInt16LE(0x800, 2)
    ficha.writeUInt16LE(0x21, 8)
    ficha.writeUInt32LE(crc32(datos), 10)
    ficha.writeUInt32LE(datos.length, 14)
    ficha.writeUInt32LE(datos.length, 18)
    ficha.writeUInt16LE(nombre.length, 22)
    const sitio = Buffer.alloc(14)
    sitio.writeUInt32LE(lugar, 10)
    const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), ficha, nombre, datos])
    indice.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), ficha, sitio, nombre]))
    cuerpos.push(local)
    lugar += local.length
  }
  const central = Buffer.concat(indice)
  const fin = Buffer.alloc(22)
  fin.writeUInt32LE(0x06054b50, 0)
  fin.writeUInt16LE(indice.length, 8)
  fin.writeUInt16LE(indice.length, 10)
  fin.writeUInt32LE(central.length, 12)
  fin.writeUInt32LE(lugar, 16)
  return Buffer.concat([...cuerpos, central, fin])
}

const xml = (t: string) => t.replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const TIPOS = 'http://schemas.openxmlformats.org/package/2006/content-types'
const LAZOS = 'http://schemas.openxmlformats.org/package/2006/relationships'
const OFICINA = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const tipos = (partes: [string, string][]) => `<Types xmlns="${TIPOS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${partes.map(([p, t]) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}+xml"/>`).join('')}</Types>`
const lazos = (partes: [string, string][]) => `<Relationships xmlns="${LAZOS}">${partes.map(([p, t], i) => `<Relationship Id="rId${i + 1}" Type="${OFICINA}/${t}" Target="${p}"/>`).join('')}</Relationships>`

/** Un documento de Word con títulos, listas, tablas y código. */
export function crearWord(markdown: string): Buffer {
  const tramo = (t: string, estilo = '') => t.split('\n').map((l, i) => `<w:r>${estilo && `<w:rPr>${estilo}</w:rPr>`}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${xml(l)}</w:t></w:r>`).join('')
  const LETRA = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>'
  const tramos = (partes: Trozo[], base = '') => partes.map((p) => tramo(p.enlace && p.enlace !== p.texto ? `${p.texto} (${p.enlace})` : p.texto, (p.estilo === 'codigo' ? LETRA : '') + (base || (p.estilo === 'negrita' ? '<w:b/>' : p.estilo === 'cursiva' ? '<w:i/>' : '')))).join('')
  const parrafo = (dentro: string, ajustes = '') => `<w:p>${ajustes && `<w:pPr>${ajustes}</w:pPr>`}${dentro}</w:p>`
  const lado = (l: string) => `<w:${l} w:val="single" w:sz="4" w:space="0" w:color="A0A0A0"/>`
  const cuerpo = leerMarkdown(markdown).map((b) => {
    switch (b.tipo) {
      case 'titulo': return parrafo(tramos(b.trozos), `<w:pStyle w:val="Heading${Math.min(b.nivel, 3)}"/>`)
      case 'parrafo': return parrafo(tramos(b.trozos))
      case 'punto': return parrafo(`${tramo(b.marca)}<w:r><w:tab/></w:r>${tramos(b.trozos)}`, `<w:spacing w:after="60"/><w:ind w:left="${360 * (b.nivel + 1)}" w:hanging="360"/>`)
      case 'codigo': return parrafo(tramo(b.texto, LETRA))
      case 'tabla': {
        const columnas = Math.max(...b.filas.map((f) => f.length))
        const filas = b.filas.map((f, i) => `<w:tr>${Array.from({ length: columnas }, (_, c) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${parrafo(tramos(f[c] ?? [], i ? '' : '<w:b/>'), '<w:spacing w:after="0"/>')}</w:tc>`).join('')}</w:tr>`)
        return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(lado).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${'<w:gridCol/>'.repeat(columnas)}</w:tblGrid>${filas.join('')}</w:tbl>${parrafo('')}`
      }
    }
  }).join('')
  const espacio = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
  const titulo = (n: number, tamano: number) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="100"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${tamano}"/></w:rPr></w:style>`
  return zip({
    '[Content_Types].xml': tipos([['word/document.xml', 'wordprocessingml.document.main'], ['word/styles.xml', 'wordprocessingml.styles']]),
    '_rels/.rels': lazos([['word/document.xml', 'officeDocument']]),
    'word/_rels/document.xml.rels': lazos([['styles.xml', 'styles']]),
    'word/styles.xml': `<w:styles ${espacio}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${titulo(1, 34)}${titulo(2, 28)}${titulo(3, 24)}</w:styles>`,
    'word/document.xml': `<w:document ${espacio}><w:body>${cuerpo}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  })
}

/** Una hoja de Excel. Solo se guarda como número lo que se puede escribir igual como número: «007» sigue siendo un texto. */
export function crearExcel(filas: string[][]): Buffer {
  const celda = (t: string, titulo: boolean) => (/^-?(0|[1-9]\d{0,14})(\.\d{1,15})?$/.test(t) ? `<c><v>${t}</v></c>` : `<c${titulo ? ' s="1"' : ''} t="inlineStr"><is><t xml:space="preserve">${xml(t.slice(0, 32_000))}</t></is></c>`)
  const espacio = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
  const uno = (que: string, dentro: string) => `<${que} count="1">${dentro}</${que}>`
  return zip({
    '[Content_Types].xml': tipos([['xl/workbook.xml', 'spreadsheetml.sheet.main'], ['xl/worksheets/sheet1.xml', 'spreadsheetml.worksheet'], ['xl/styles.xml', 'spreadsheetml.styles']]),
    '_rels/.rels': lazos([['xl/workbook.xml', 'officeDocument']]),
    'xl/_rels/workbook.xml.rels': lazos([['worksheets/sheet1.xml', 'worksheet'], ['styles.xml', 'styles']]),
    'xl/workbook.xml': `<workbook ${espacio} xmlns:r="${OFICINA}"><sheets><sheet name="Resultado" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/styles.xml': `<styleSheet ${espacio}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>${uno('borders', '<border/>')}${uno('cellStyleXfs', '<xf/>')}<cellXfs count="2"><xf xfId="0"/><xf xfId="0" fontId="1" applyFont="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': `<worksheet ${espacio}><sheetFormatPr defaultColWidth="18" defaultRowHeight="15"/><sheetData>${filas.map((f, i) => `<row>${f.map((c) => celda(c, i === 0)).join('')}</row>`).join('')}</sheetData></worksheet>`,
  })
}

const EXTENSIONES: Record<string, string> = { javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', tsx: 'tsx', jsx: 'jsx', python: 'py', py: 'py', html: 'html', css: 'css', sql: 'sql', json: 'json', bash: 'sh', sh: 'sh', shell: 'sh', powershell: 'ps1', java: 'java', c: 'c', cpp: 'cpp', csharp: 'cs', cs: 'cs', go: 'go', rust: 'rs', php: 'php', ruby: 'rb', r: 'r', yaml: 'yaml', xml: 'xml', markdown: 'md', vba: 'bas' }

/** El texto que se muestra y, si es un archivo, su contenido y su extensión. */
function preparar(formato: Formato, bruto: string): { texto: string; datos?: string | Buffer; extension?: string; aviso?: string } {
  if (formato === 'texto') return { texto: bruto }
  // Un documento puede llevar bloques de código dentro: solo se quita la envoltura si lo rodea entero.
  if (formato === 'documento') {
    const texto = /^\s*```(markdown|md)\s*\n[^]*```\s*$/i.test(bruto) ? sinValla(bruto).texto : bruto
    return { texto, datos: crearWord(texto), extension: 'docx' }
  }
  const { texto, lenguaje } = sinValla(bruto)
  if (formato === 'codigo') return { texto, datos: `${texto}\n`, extension: EXTENSIONES[lenguaje] ?? 'txt' }
  if (formato === 'tabla') return { texto, datos: crearExcel(leerCsv(texto)), extension: 'xlsx' }
  try {
    const legible = JSON.stringify(JSON.parse(texto), null, 2)
    return { texto: legible, datos: `${legible}\n`, extension: 'json' }
  } catch {
    return { texto, datos: `${texto}\n`, extension: 'txt', aviso: 'El resultado no es JSON válido, así que se guardó como texto.' }
  }
}

const simple = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '') || 'resultado'

/** Los resultados del flujo, en el orden de sus caminos. Los que son archivos quedan guardados. */
export async function entregar(estado: typeof Estado.State, formatos: Record<string, Formato>): Promise<Entrega[]> {
  const entregas: Entrega[] = []
  for (const { id, titulo, texto: bruto } of resultados(estado)) {
    const formato = formatos[id] ?? 'texto'
    const { texto, datos, extension, aviso } = preparar(formato, bruto)
    let archivo: string | undefined
    if (datos !== undefined) {
      const varios = Object.keys(estado.resultados).length > 1
      const base = simple(path.basename(path.dirname(CARPETA))) + (varios ? `-${simple(titulo)}` : '')
      const fecha = new Date().toLocaleString('sv-SE').replace(/[-:]/g, '').replace(' ', '-')
      await mkdir(CARPETA, { recursive: true })
      for (let i = 1; !archivo; i++) {
        const nombre = `r-${base}-${fecha}${i > 1 ? `-${i}` : ''}.${extension}`
        // Nunca reemplaza un resultado anterior.
        await writeFile(path.join(CARPETA, nombre), datos, { flag: 'wx' }).then(() => { archivo = nombre }, (e: NodeJS.ErrnoException) => { if (e.code !== 'EEXIST') throw e })
      }
    }
    entregas.push({ titulo, formato, texto, archivo, aviso })
  }
  return entregas
}
