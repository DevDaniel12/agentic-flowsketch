// Las instrucciones y skills del agente, leídas de una carpeta o de un enlace.
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'

const MAX_ARCHIVOS = 32
const MAX_TEXTO = 100_000
const NOMBRES = new Set(['agents.md', 'claude.md', 'instrucciones.md', 'instructions.md', 'skill.md'])
const cache = new Map<string, string>()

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

function leerCarpeta(carpeta: string): string {
  const raiz = realpathSync(carpeta)
  const hallados: string[] = []
  const recorrer = (dir: string, profundidad: number) => {
    if (profundidad > 3 || hallados.length >= MAX_ARCHIVOS) return
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (hallados.length >= MAX_ARCHIVOS) return
      if (e.name.startsWith('.')) continue
      const ruta = path.join(dir, e.name)
      const info = lstatSync(ruta)
      if (info.isSymbolicLink()) continue
      if (info.isDirectory()) recorrer(ruta, profundidad + 1)
      else if (info.isFile() && NOMBRES.has(e.name.toLowerCase())) hallados.push(ruta)
    }
  }
  recorrer(raiz, 0)
  hallados.sort((a, b) => a.localeCompare(b, 'es'))
  return juntar(hallados.map((archivo) => ({ nombre: path.relative(raiz, archivo).replaceAll('\\', '/'), texto: readFileSync(archivo, 'utf8') })))
}

const publica = (url: string) => {
  if (!URL.canParse(url)) return false
  const u = new URL(url)
  const sitio = u.hostname.replace(/\.$/, '')
  return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && sitio.includes('.') && !/^(localhost|.*\.(localhost|local|internal|lan|home|home\.arpa))$/i.test(sitio) && !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(sitio)
}

async function bajar(url: string): Promise<string> {
  if (!publica(url)) throw new Error('El enlace del agente tiene que ser público y empezar por http:// o https://.')
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15_000) })
  if (!r.ok) throw new Error(`No se pudo leer el enlace del agente (${r.status}).`)
  if (r.url && !publica(r.url)) throw new Error('El enlace del agente redirige a un sitio que no se puede leer.')
  const texto = await r.text()
  return texto.length > MAX_TEXTO ? texto.slice(0, MAX_TEXTO) : texto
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

/** El texto de las instrucciones y skills de esa carpeta o enlace. */
export async function textoDeAgente(origen: string): Promise<string> {
  const clave = origen.trim()
  if (!clave) return ''
  const visto = cache.get(clave)
  if (visto !== undefined) return visto
  const texto = /^https?:\/\//i.test(clave) ? await leerEnlace(clave) : leerCarpeta(clave)
  cache.set(clave, texto)
  return texto
}

export const conAgente = (sistema: string, agente = '') => [agente, sistema].filter((t) => t.trim()).join('\n\n')
