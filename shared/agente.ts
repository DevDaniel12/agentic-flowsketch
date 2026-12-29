// Lee las instrucciones y las skills de una carpeta o de un enlace para que un agente las use.
import { lstat, readdir, readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import { leerOrigen } from './origenes.ts'

const MAX_ARCHIVOS = 32
const MAX_TEXTO = 100_000
const NOMBRES = new Set(['agents.md', 'claude.md', 'instrucciones.md', 'instructions.md', 'skill.md'])

const dentro = (raiz: string, ruta: string) => {
  const rel = path.relative(raiz, ruta)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

async function archivosDe(raiz: string, dir: string, profundidad: number, hallados: string[]): Promise<void> {
  if (profundidad > 3 || hallados.length >= MAX_ARCHIVOS) return
  const entradas = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const e of entradas) {
    if (hallados.length >= MAX_ARCHIVOS) return
    if (e.name.startsWith('.')) continue
    const ruta = path.join(dir, e.name)
    const info = await lstat(ruta).catch(() => undefined)
    if (!info || info.isSymbolicLink()) continue
    if (info.isDirectory()) await archivosDe(raiz, ruta, profundidad + 1, hallados)
    else if (info.isFile() && NOMBRES.has(e.name.toLowerCase()) && dentro(raiz, ruta)) hallados.push(ruta)
  }
}

function juntar(partes: { nombre: string; texto: string }[]): string {
  const bloques: string[] = []
  let total = 0
  for (const { nombre, texto } of partes) {
    const cuerpo = texto.replace(/^\uFEFF/, '').trim()
    if (!cuerpo) continue
    const bloque = `## ${nombre}\n${cuerpo}`
    if (total + bloque.length > MAX_TEXTO) break
    bloques.push(bloque)
    total += bloque.length
  }
  return bloques.join('\n\n')
}

async function leerCarpeta(carpeta: string): Promise<string> {
  const raiz = await realpath(carpeta).catch(() => '')
  if (!raiz) throw new Error(`No se pudo abrir la carpeta del agente: ${carpeta}`)
  const hallados: string[] = []
  await archivosDe(raiz, raiz, 0, hallados)
  hallados.sort((a, b) => a.localeCompare(b, 'es'))
  const partes = []
  for (const archivo of hallados) partes.push({ nombre: path.relative(raiz, archivo).replaceAll('\\', '/'), texto: await readFile(archivo, 'utf8') })
  return juntar(partes)
}

const publica = (url: string) => {
  const origen = leerOrigen(url)
  return typeof origen !== 'string' && origen.tipo === 'enlace'
}

async function bajar(url: string): Promise<string> {
  if (!publica(url)) throw new Error('El enlace del agente tiene que ser público y empezar por http:// o https://.')
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000) })
  if (!r.ok) throw new Error(`No se pudo leer el enlace del agente (${r.status}).`)
  if (r.url && !publica(r.url)) throw new Error('El enlace del agente redirige a un sitio que no se puede leer.')
  const texto = await r.text()
  if (texto.length > MAX_TEXTO) return texto.slice(0, MAX_TEXTO)
  return texto
}

async function leerEnlace(url: string): Promise<string> {
  const github = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(url)
  if (github) {
    const [, usuario, repo] = github
    const partes = []
    for (const nombre of ['AGENTS.md', 'CLAUDE.md', 'INSTRUCCIONES.md', 'instructions.md']) {
      const texto = await bajar(`https://raw.githubusercontent.com/${usuario}/${repo}/HEAD/${nombre}`).catch(() => '')
      if (texto.trim()) partes.push({ nombre, texto })
    }
    return juntar(partes)
  }
  const texto = await bajar(url)
  const limpio = /<\/?[a-z][\s\S]*>/i.test(texto) ? texto.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : texto
  return juntar([{ nombre: url, texto: limpio }])
}

/** El texto de las instrucciones y skills. Vacío si no hay ninguna. */
export async function leerAgente(origen: string): Promise<string> {
  const t = origen.trim()
  if (!t) return ''
  return /^https?:\/\//i.test(t) ? leerEnlace(t) : leerCarpeta(t)
}
