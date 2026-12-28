// Los tipos de resultado de un nodo Fin y cómo se leen. Lo comparten el editor y los proyectos creados.

export type Formato = 'texto' | 'documento' | 'codigo' | 'tabla' | 'json'
export const FORMATOS: [Formato, string][] = [['texto', 'Texto'], ['documento', 'Documento (Word)'], ['codigo', 'Código'], ['tabla', 'Tabla (Excel)'], ['json', 'Datos (JSON)']]

/** Lo que entregó un nodo Fin. `archivo` es el nombre con el que se guardó, si se guardó. */
export type Entrega = { titulo: string; formato: Formato; texto: string; archivo?: string; aviso?: string }

/** Lo que se pide al modelo que escribe un resultado, para que tenga la forma que espera el Fin. */
export const PEDIDOS: Record<Exclude<Formato, 'texto'>, string> = {
  documento: 'Formato: tu respuesta se guarda tal cual como documento. Escribe solo el documento, en Markdown y con títulos, sin comentarios antes ni después.',
  codigo: 'Formato: responde con un solo bloque de código Markdown que indique su lenguaje, sin texto antes ni después.',
  tabla: 'Formato: responde solo con una tabla en CSV separada por comas. La primera fila son los títulos. Pon entre comillas dobles los valores con comas y escribe los números sin separador de miles y con punto decimal. Sin texto antes ni después.',
  json: 'Formato: responde solo con JSON válido, sin texto antes ni después.',
}

/** Si el texto trae un único bloque de código, su contenido y su lenguaje. */
export function sinValla(t: string): { texto: string; lenguaje: string } {
  const lineas = t.replace(/\r\n?/g, '\n').split('\n')
  const vallas = lineas.flatMap((l, i) => (/^\s*```/.test(l) ? [i] : []))
  if (vallas.length !== 2) return { texto: t.trim(), lenguaje: '' }
  const [a, b] = vallas as [number, number]
  return { texto: lineas.slice(a + 1, b).join('\n'), lenguaje: lineas[a]!.trim().slice(3).trim().split(/\s/)[0]!.toLowerCase() }
}

/** Lee CSV con comillas dobles. Omite las filas vacías. */
export function leerCsv(t: string): string[][] {
  const filas: string[][] = []
  let fila: string[] = []
  let celda = ''
  let dentro = false
  const cerrarCelda = () => { fila.push(celda.trim()); celda = '' }
  const cerrarFila = () => { cerrarCelda(); if (fila.some(Boolean)) filas.push(fila); fila = [] }
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!
    if (dentro) {
      if (c !== '"') celda += c
      else if (t[i + 1] === '"') { celda += '"'; i++ } else dentro = false
    } else if (c === '"' && !celda.trim()) { dentro = true; celda = '' } else if (c === ',') cerrarCelda()
    else if (c === '\n') cerrarFila()
    else if (c !== '\r') celda += c
  }
  cerrarFila()
  return filas
}

export type Trozo = { texto: string; estilo?: 'negrita' | 'cursiva' | 'codigo'; enlace?: string }
export type Bloque =
  | { tipo: 'titulo'; nivel: number; trozos: Trozo[] }
  | { tipo: 'parrafo'; trozos: Trozo[] }
  | { tipo: 'punto'; marca: string; nivel: number; trozos: Trozo[] }
  | { tipo: 'codigo'; texto: string }
  | { tipo: 'tabla'; filas: Trozo[][][] }

function trozos(t: string): Trozo[] {
  const partes: Trozo[] = []
  let fin = 0
  // Cada opción se detiene en su propia marca: un texto lleno de asteriscos no la hace lenta.
  for (const m of t.matchAll(/\*\*([^*]+)\*\*|`([^`]+)`|\*([^*\s][^*]*)\*|\[([^[\]]{1,500})\]\((https?:\/\/[^\s()]{1,2000})\)/g)) {
    if (m.index > fin) partes.push({ texto: t.slice(fin, m.index) })
    partes.push(m[1] ? { texto: m[1], estilo: 'negrita' } : m[2] ? { texto: m[2], estilo: 'codigo' } : m[3] ? { texto: m[3], estilo: 'cursiva' } : { texto: m[4]!, enlace: m[5]! })
    fin = m.index + m[0].length
  }
  if (fin < t.length) partes.push({ texto: t.slice(fin) })
  return partes
}

/** Lee lo más común de Markdown: títulos, listas, negritas, enlaces, tablas y bloques de código. El resto queda como texto. */
export function leerMarkdown(t: string): Bloque[] {
  const bloques: Bloque[] = []
  const lineas = t.replace(/\r\n?/g, '\n').split('\n')
  let parrafo: string[] = []
  const cerrar = () => { if (parrafo.length) bloques.push({ tipo: 'parrafo', trozos: trozos(parrafo.join('\n')) }); parrafo = [] }
  const celdas = (l: string) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => trozos(c.trim()))
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i]!
    const titulo = l.match(/^(#{1,6}) +(\S.*)$/)
    const punto = l.match(/^( {0,12})([-*+]|\d{1,3}[.)]) +(\S.*)$/)
    if (/^\s*```/.test(l)) {
      cerrar()
      const dentro: string[] = []
      while (++i < lineas.length && !/^\s*```/.test(lineas[i]!)) dentro.push(lineas[i]!)
      bloques.push({ tipo: 'codigo', texto: dentro.join('\n') })
    } else if (l.includes('|') && /^[\s|:-]*-[\s|:-]*$/.test(lineas[i + 1] ?? '') && lineas[i + 1]!.includes('|')) {
      cerrar()
      const filas = [celdas(l)]
      for (i += 2; i < lineas.length && lineas[i]!.includes('|'); i++) filas.push(celdas(lineas[i]!))
      i--
      bloques.push({ tipo: 'tabla', filas })
    } else if (titulo) { cerrar(); bloques.push({ tipo: 'titulo', nivel: titulo[1]!.length, trozos: trozos(titulo[2]!) }) }
    else if (punto) { cerrar(); bloques.push({ tipo: 'punto', marca: /\d/.test(punto[2]!) ? punto[2]! : '•', nivel: Math.floor(punto[1]!.length / 2), trozos: trozos(punto[3]!) }) }
    else if (!l.trim() || /^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) cerrar()
    else parrafo.push(l)
  }
  cerrar()
  return bloques
}
