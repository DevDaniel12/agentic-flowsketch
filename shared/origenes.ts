// De dónde salen los documentos: una carpeta o un enlace por línea. Lo usan el editor, el servidor y el proyecto creado.

export type Origen =
  | { tipo: 'carpeta'; ruta: string; absoluta: boolean }
  | { tipo: 'enlace'; url: string }
  | { tipo: 'drive'; id: string; url: string }

export const MAX_ORIGENES = 20
const MAX_LARGO = 1000

// Al copiar una ruta en Windows vienen comillas y, a veces, un carácter invisible delante.
const limpiar = (t: string) => {
  const s = t.replace(/^[\s\p{Cf}]+/u, '').trimEnd()
  return (/^(?:"([^"]*)"|'([^']*)'|“([^”]*)”|«([^»]*)»)$/.exec(s)?.slice(1).find((x) => x !== undefined) ?? s).trim()
}

/** Los orígenes escritos, sin repetir. Se corta uno después del máximo: basta para saber que sobran. */
export const separarOrigenes = (t: string): string[] => [...new Set(t.split('\n').map(limpiar).filter(Boolean))].slice(0, MAX_ORIGENES + 1)

/** Entiende un origen, o devuelve un texto que dice qué tiene de malo. */
export function leerOrigen(texto: string): Origen | string {
  const o = limpiar(texto)
  if (o.length > MAX_LARGO) return `Una carpeta o enlace es demasiado largo (máximo ${MAX_LARGO} caracteres): «${o.slice(0, 40)}…».`
  if (/[`\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800]/u.test(o)) {
    return `«${o.replace(/[^\p{L}\p{N}\p{P} ]/gu, '�').slice(0, 80)}» tiene caracteres invisibles o comillas invertidas. Escríbelo de nuevo a mano.`
  }
  if (/^[a-z][a-z\d+.-]+:/i.test(o)) return leerEnlace(o)
  if (/^(www\.|(drive|docs)\.google\.com\b)/i.test(o)) return `Al enlace «${o}» le falta «https://» al principio.`
  return leerCarpeta(o)
}

/** Dice qué tiene de malo un origen, o nada si se puede usar. */
export function revisarOrigen(o: string): string | undefined {
  const r = leerOrigen(o)
  return typeof r === 'string' ? r : undefined
}

export const usaDrive = (origenes: string[]): boolean => origenes.some((o) => { const r = leerOrigen(o); return typeof r !== 'string' && r.tipo === 'drive' })

function leerCarpeta(o: string): Origen | string {
  // Al abrir una ruta de red, Windows envía la identificación del usuario a ese servidor, y el flujo puede ser de otra persona.
  if (/^[\\/]{2}/.test(o)) return `Las carpetas de red no se leen con la ruta «${o}». Conéctala como unidad en Windows y escribe, por ejemplo, Z:\\carpeta.`
  const partes = o.split(/[\\/]+/).filter((p) => p && p !== '.')
  const windows = /^[a-z]:[\\/]/i.test(o)
  if (o.startsWith('~')) return `Escribe la ruta completa de la carpeta, sin «~»: «${o}».`
  if (windows || o.startsWith('/')) {
    if (partes.some((p) => p.startsWith('.') && p !== '..')) return `«${o}» pasa por una carpeta oculta, y esas no se leen.`
    if (windows && /[:*?"<>|]/.test(o.slice(2))) return `La ruta «${o}» tiene caracteres que no se admiten en una carpeta.`
    return { tipo: 'carpeta', ruta: o, absoluta: true }
  }
  if (!partes.length || o.startsWith('\\') || partes.some((p) => p.startsWith('.')) || /[:*?"<>|]/.test(o)) {
    return `La carpeta «${o}» debe estar dentro del proyecto y no estar oculta. Si está en otro sitio, escribe su ruta completa.`
  }
  return { tipo: 'carpeta', ruta: partes.join('/'), absoluta: false }
}

const DE_GOOGLE = /^((mail|calendar|keep|meet|chat|contacts|classroom|photos|accounts|myaccount|script|colab\.research)\.google\.com|photos\.app\.goo\.gl)$/
// Solo un aviso temprano. Quien impide de verdad leer una dirección privada es `direcciones.ts`, al conectar.
const DE_CASA = /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\.[\d.]+$|^\[|^[^.]*$|\.(localhost|local|internal|lan|home|home\.arpa)$/

function leerEnlace(o: string): Origen | string {
  if (!/^https?:/i.test(o)) return `«${o}» no se puede leer. Escribe la ruta de una carpeta o un enlace que empiece por https://.`
  if (!URL.canParse(o)) return `El enlace «${o}» no está bien escrito. Cópialo entero desde el navegador.`
  const u = new URL(o)
  const sitio = u.hostname.replace(/\.$/, '')
  if (u.username || u.password) return `El enlace a «${sitio}» no puede llevar usuario ni contraseña.`
  if (DE_CASA.test(sitio)) return `El enlace «${o}» lleva a este equipo o a una red privada. Usa un enlace público.`
  // `/d/e/` es un documento publicado en la web: cualquiera puede leerlo sin cuenta.
  if (['drive.google.com', 'docs.google.com'].includes(sitio) && !u.pathname.includes('/d/e/')) {
    if (/^\/forms\//.test(u.pathname)) return 'Un formulario de Google no se puede leer. Usa el enlace de su hoja de respuestas.'
    const id = /\/(?:folders|d)\/([\w-]+)/.exec(u.pathname)?.[1] ?? (/^\/(open|uc)$/.test(u.pathname) ? u.searchParams.get('id') : '')
    if (!id || !/^[\w-]+$/.test(id)) return `El enlace «${o}» no es de una carpeta ni de un archivo de Google Drive. Ábrelo en Drive y copia su enlace.`
    return { tipo: 'drive', id, url: u.href }
  }
  if (DE_GOOGLE.test(sitio)) return `No se puede leer «${sitio}» desde este nodo. De Google se admiten carpetas y archivos de Drive, y documentos, hojas y presentaciones.`
  return { tipo: 'enlace', url: u.href }
}
