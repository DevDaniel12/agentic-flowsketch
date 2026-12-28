// Lee documentos de Google Drive con la cuenta que conectaste. Solo lectura.
import { avisar, descifrar, esDocumento, LIMITES, mensajeDe, SinConexion, type EnDrive } from './documentos.ts'
import { google } from './google.ts'
import { textoDePdf } from './pdf.ts'

const API = 'https://www.googleapis.com/drive/v3/files'
const CARPETA = 'application/vnd.google-apps.folder'
const EXPORTAR: Record<string, string> = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.presentation': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
}
const CAMPOS = 'id,name,mimeType,modifiedTime,size'
type Archivo = { id: string; name: string; mimeType: string; modifiedTime?: string; size?: string }

async function pedir(ruta: string): Promise<Response> {
  try {
    return await google(API + ruta)
  } catch (error) {
    // Sin conexión tampoco se puede renovar la sesión, y ese fallo no lleva `dudoso`.
    if ((error as { dudoso?: boolean }).dudoso || mensajeDe(error).includes('(sin respuesta válida)')) throw new SinConexion(mensajeDe(error))
    throw error
  }
}

const seLee = (a: Archivo) => !a.name.startsWith('.') && (a.mimeType in EXPORTAR || ['application/pdf', 'text/plain', 'text/markdown'].includes(a.mimeType) || esDocumento(a.name))

async function textoDe(a: Archivo): Promise<string> {
  const formato = EXPORTAR[a.mimeType]
  if (formato) return (await pedir(`/${a.id}/export?mimeType=${encodeURIComponent(formato)}`)).text()
  if (Number(a.size ?? 0) > LIMITES.bytes) throw new Error(`ocupa más de ${LIMITES.bytes / 1e6} MB`)
  const r = await pedir(`/${a.id}?alt=media&supportsAllDrives=true`)
  const datos = new Uint8Array(await r.arrayBuffer())
  return a.mimeType === 'application/pdf' || /\.pdf$/i.test(a.name) ? textoDePdf(datos) : descifrar(datos)
}

/** Los archivos de una carpeta y sus subcarpetas, con su ruta como nombre. No sigue los accesos directos, que pueden llevar fuera. */
async function listar(raiz: string): Promise<Archivo[]> {
  const archivos: Archivo[] = []
  const carpetas = [{ id: raiz, ruta: '' }]
  const vistas = new Set([raiz])
  let vistos = 0
  for (const c of carpetas) {
    let pagina: string | undefined
    do {
      const consulta = new URLSearchParams({ q: `'${c.id}' in parents and trashed = false`, fields: `nextPageToken,files(${CAMPOS})`, pageSize: '1000', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true', ...(pagina ? { pageToken: pagina } : {}) })
      const datos = (await (await pedir(`?${consulta}`)).json()) as { files?: Archivo[]; nextPageToken?: string }
      for (const a of datos.files ?? []) {
        if (++vistos > LIMITES.vistos || archivos.length >= LIMITES.archivos) {
          avisar(`la carpeta de Drive es demasiado grande: solo se usan los primeros ${archivos.length} documentos. Elige una más pequeña.`)
          return archivos
        }
        if (a.mimeType === CARPETA) {
          if (!vistas.has(a.id) && !a.name.startsWith('.')) { vistas.add(a.id); carpetas.push({ id: a.id, ruta: `${c.ruta}${a.name}/` }) }
        } else if (seLee(a)) archivos.push({ ...a, name: c.ruta + a.name })
      }
      pagina = datos.nextPageToken
    } while (pagina)
  }
  return archivos
}

/** Lee un archivo o una carpeta. Solo descarga lo que cambió desde `previos`. */
export async function leerDrive(id: string, previos: Record<string, EnDrive | undefined>): Promise<Record<string, EnDrive>> {
  const raiz = (await (await pedir(`/${id}?fields=${CAMPOS}&supportsAllDrives=true`)).json()) as Archivo
  const esCarpeta = raiz.mimeType === CARPETA
  if (!esCarpeta && !seLee(raiz)) throw new Error(`«${raiz.name}» no es un documento que se pueda leer. Se admiten carpetas, documentos, hojas y presentaciones de Google, PDF, Markdown y textos.`)
  const leidos: Record<string, EnDrive> = {}
  let total = 0
  for (const a of esCarpeta ? await listar(id) : [raiz]) {
    const previo = previos[a.id]
    let texto: string
    try {
      texto = previo && a.modifiedTime && previo.modificado === a.modifiedTime ? previo.texto : await textoDe(a)
    } catch (error) {
      if (!esCarpeta) throw error
      const copia = error instanceof SinConexion ? previo : undefined
      avisar(`no pude leer «${a.name}» de Drive: ${mensajeDe(error)}${copia ? ' Uso la última copia guardada.' : ''}`)
      // Conserva la fecha de la copia, para volver a leerlo la próxima vez.
      if (copia) leidos[a.id] = copia
      continue
    }
    if ((total += texto.length) > LIMITES.texto) {
      avisar(`la carpeta de Drive tiene demasiado texto: solo se usan los primeros ${Object.keys(leidos).length} documentos. Elige una más pequeña.`)
      break
    }
    if (!texto.trim()) avisar(`«${a.name}» no tiene texto que leer. Si es un PDF escaneado, pásale antes un OCR.`)
    leidos[a.id] = { nombre: a.name, modificado: a.modifiedTime, texto }
  }
  return leidos
}
