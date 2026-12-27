import type { StructuredToolInterface } from '@langchain/core/tools'
import { tool } from 'langchain'
import { z } from 'zod'
import { acortar, citar, enLinea, pedirAprobacion, RECHAZADO } from './aprobacion.ts'
import { advertencia, cambiar, enviarJson, google } from './google.ts'
import { comoDatos } from './herramienta.ts'
import { textoDePdf } from './pdf.ts'

const API = 'https://www.googleapis.com/drive/v3/files'
const SUBIDA = 'https://www.googleapis.com/upload/drive/v3/files'
type Archivo = { id: string; name: string; mimeType: string; modifiedTime?: string; webViewLink?: string }
const id = z.string().regex(/^[\w-]+$/).describe('Id del archivo, obtenido con drive_buscar')

const datosDe = async (archivo: string) => (await (await google(`${API}/${archivo}?fields=id,name,mimeType,modifiedTime,webViewLink&supportsAllDrives=true`)).json()) as Archivo
const ficha = (a: Archivo, max = Infinity) => `Archivo: ${acortar(enLinea(a.name), max)}\nTipo: ${enLinea(a.mimeType)}\nModificado: ${a.modifiedTime ?? '?'}\nEnlace: ${a.webViewLink ?? '?'}`
const EXPORTAR: Record<string, string> = {
  'application/vnd.google-apps.document': 'text/plain',
  'application/vnd.google-apps.presentation': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
}
/** El tipo que declara Google. Quien subió el archivo pudo elegirlo, así que no se pasa a la IA si no parece un tipo. */
const tipoDe = (a: Archivo) => (/^[\w.+-]{1,50}\/[\w.+-]{1,100}$/.test(a.mimeType) ? a.mimeType : 'desconocido')
const esTexto = (tipo: string) => tipo.startsWith('text/') || tipo === 'application/json'

export function drive(permiso: 'leer' | 'crear' | 'todo'): StructuredToolInterface[] {
  const lectura = [
    tool(async ({ texto, maximo }) => {
      const t = texto.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
      const q = `(name contains '${t}' or fullText contains '${t}') and trashed = false`
      const datos = (await (await google(`${API}?${new URLSearchParams({ q, pageSize: String(maximo), fields: 'files(id,name,mimeType,modifiedTime,webViewLink)', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' })}`)).json()) as { files?: Archivo[] }
      return datos.files?.length ? comoDatos(datos.files.map((a) => `Id: ${a.id}\n${ficha(a, 150)}`).join('\n\n')) : 'No hay archivos que coincidan.'
    }, { name: 'drive_buscar', description: 'Busca archivos por nombre o contenido', schema: z.object({ texto: z.string(), maximo: z.number().int().min(1).max(20).default(10) }) }),
    tool(async (a) => {
      const archivo = await datosDe(a.id)
      const formato = EXPORTAR[archivo.mimeType]
      if (formato) return comoDatos(await (await google(`${API}/${a.id}/export?mimeType=${encodeURIComponent(formato)}`)).text())
      if (esTexto(archivo.mimeType)) return comoDatos(await (await google(`${API}/${a.id}?alt=media`)).text())
      if (archivo.mimeType === 'application/pdf') {
        const datos = new Uint8Array(await (await google(`${API}/${a.id}?alt=media`)).arrayBuffer())
        try {
          return comoDatos(await textoDePdf(datos))
        } catch (error) {
          return `No pude leer este PDF: ${enLinea((error as Error).message)}.`
        }
      }
      return `No puedo leer archivos de tipo ${tipoDe(archivo)}.`
    }, { name: 'drive_leer', description: 'Lee el texto de un documento, hoja, presentación, PDF o archivo de texto', schema: z.object({ id }) }),
  ]
  const creacion = [
    tool(async ({ nombre, contenido }) => {
      const limite = `flowsketch-${crypto.randomUUID()}`
      const cuerpo = `--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nombre, mimeType: 'text/plain' })}\r\n--${limite}\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${contenido}\r\n--${limite}--`
      return cambiar(`crear en Drive el archivo «${enLinea(nombre)}»`, `${SUBIDA}?uploadType=multipart&fields=id,webViewLink`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${limite}` }, body: cuerpo })
    }, { name: 'drive_crear', description: 'Crea un archivo de texto privado en Mi unidad', schema: z.object({ nombre: z.string().min(1).max(200), contenido: z.string() }) }),
  ]
  const cambios = [
    tool(async (a) => {
      const archivo = await datosDe(a.id)
      if (!esTexto(archivo.mimeType)) return `Solo puedo modificar archivos de texto, y este es ${tipoDe(archivo)}.`
      if (!pedirAprobacion('Reemplazar todo el contenido de un archivo', `${advertencia()}${ficha(archivo)}\n\nContenido nuevo:\n${citar(a.contenido)}`)) return RECHAZADO
      return cambiar(`reemplazar el contenido de «${enLinea(archivo.name)}»`, `${SUBIDA}/${a.id}?uploadType=media&supportsAllDrives=true`, { method: 'PATCH', headers: { 'Content-Type': archivo.mimeType }, body: a.contenido })
    }, { name: 'drive_modificar', description: 'Reemplaza todo el contenido de un archivo de texto. Una persona lo aprueba antes', schema: z.object({ id, contenido: z.string() }) }),
    tool(async (a) => {
      const archivo = await datosDe(a.id)
      const titulo = archivo.mimeType === 'application/vnd.google-apps.folder' ? 'Mover una carpeta y todo su contenido a la papelera' : 'Mover un archivo a la papelera'
      if (!pedirAprobacion(titulo, advertencia() + ficha(archivo))) return RECHAZADO
      return cambiar(`mover a la papelera «${enLinea(archivo.name)}»`, `${API}/${a.id}?supportsAllDrives=true`, enviarJson('PATCH', { trashed: true }))
    }, { name: 'drive_borrar', description: 'Mueve un archivo a la papelera. Una persona lo aprueba antes', schema: z.object({ id }) }),
  ]
  return [...lectura, ...(permiso === 'leer' ? [] : creacion), ...(permiso === 'todo' ? cambios : [])]
}
