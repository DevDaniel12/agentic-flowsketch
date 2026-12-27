import type { StructuredToolInterface } from '@langchain/core/tools'
import { tool } from 'langchain'
import { z } from 'zod'
import { pedirAprobacion, RECHAZADO } from './aprobacion.ts'
import { enviarJson, google } from './google.ts'
import { recortar } from './herramienta.ts'

const API = 'https://gmail.googleapis.com/gmail/v1/users/me'
type Parte = { mimeType?: string; body?: { data?: string }; parts?: Parte[]; headers?: { name: string; value: string }[] }
type Correo = { id: string; threadId: string; snippet?: string; payload?: Parte }

const cabecera = (c: Correo, nombre: string) => c.payload?.headers?.find((h) => h.name.toLowerCase() === nombre.toLowerCase())?.value ?? ''
const id = z.string().regex(/^[\w-]+$/).describe('Id del correo, obtenido con gmail_buscar')

function cuerpo(parte: Parte | undefined, tipo: string): string {
  if (!parte) return ''
  if (parte.mimeType === tipo && parte.body?.data) return Buffer.from(parte.body.data, 'base64url').toString('utf8')
  return (parte.parts ?? []).map((p) => cuerpo(p, tipo)).filter(Boolean).join('\n')
}
const sinHtml = (h: string) => h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<(br|\/p|\/div|\/tr)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

const leer = async (correo: string, formato = 'full') => (await (await google(`${API}/messages/${correo}?format=${formato}`)).json()) as Correo
const ficha = (c: Correo) => `De: ${cabecera(c, 'From')}\nPara: ${cabecera(c, 'To')}\nFecha: ${cabecera(c, 'Date')}\nAsunto: ${cabecera(c, 'Subject')}`

const redaccion = z.object({
  para: z.string().describe('Direcciones separadas por comas'),
  asunto: z.string(),
  texto: z.string(),
  respondeA: id.optional().describe('Id del correo al que se responde, si es una respuesta'),
})
type Redaccion = z.infer<typeof redaccion>

export function componer(r: Redaccion, original?: Correo): { raw: string; threadId?: string } {
  // Sin saltos de línea: un correo ajeno no puede colar cabeceras como Bcc.
  const linea = (t: string) => t.replace(/[\r\n]+/g, ' ').trim()
  const referencia = original ? linea(cabecera(original, 'Message-ID')) : ''
  const lineas = [
    `To: ${linea(r.para)}`,
    `Subject: =?UTF-8?B?${Buffer.from(linea(r.asunto)).toString('base64')}?=`,
    ...(referencia ? [`In-Reply-To: ${referencia}`, `References: ${referencia}`] : []),
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(r.texto).toString('base64').replace(/.{76}/g, '$&\r\n'),
  ]
  return { raw: Buffer.from(lineas.join('\r\n')).toString('base64url'), ...(original ? { threadId: original.threadId } : {}) }
}
const preparar = async (r: Redaccion) => componer(r, r.respondeA ? await leer(r.respondeA, 'metadata') : undefined)

const CAMBIOS = {
  archivar: { removeLabelIds: ['INBOX'] },
  marcar_leido: { removeLabelIds: ['UNREAD'] },
  marcar_no_leido: { addLabelIds: ['UNREAD'] },
  destacar: { addLabelIds: ['STARRED'] },
} as const

export function gmail(permiso: 'leer' | 'crear' | 'todo'): StructuredToolInterface[] {
  const lectura = [
    tool(async ({ consulta, maximo }) => {
      const datos = (await (await google(`${API}/messages?${new URLSearchParams({ q: consulta, maxResults: String(maximo) })}`)).json()) as { messages?: { id: string }[] }
      const correos = await Promise.all((datos.messages ?? []).map((m) => leer(m.id, 'metadata')))
      return correos.map((c) => `Id: ${c.id}\n${ficha(c)}\n${c.snippet ?? ''}`).join('\n\n') || 'No hay correos que coincidan.'
    }, { name: 'gmail_buscar', description: 'Busca correos con la sintaxis de Gmail, por ejemplo: from:ana newer_than:7d', schema: z.object({ consulta: z.string(), maximo: z.number().int().min(1).max(20).default(10) }) }),
    tool(async (a) => {
      const c = await leer(a.id)
      return recortar(`${ficha(c)}\n\n${cuerpo(c.payload, 'text/plain') || sinHtml(cuerpo(c.payload, 'text/html'))}`)
    }, { name: 'gmail_leer', description: 'Lee un correo completo', schema: z.object({ id }) }),
  ]
  const creacion = [
    tool(async (r) => {
      await google(`${API}/drafts`, enviarJson('POST', { message: await preparar(r) }))
      return 'Borrador creado.'
    }, { name: 'gmail_crear_borrador', description: 'Crea un borrador sin enviarlo', schema: redaccion }),
  ]
  const cambios = [
    tool(async (r) => {
      if (!pedirAprobacion('Enviar un correo', `Para: ${r.para}\nAsunto: ${r.asunto}\n\n${r.texto}`)) return RECHAZADO
      await google(`${API}/messages/send`, enviarJson('POST', await preparar(r)))
      return `Correo enviado a ${r.para}.`
    }, { name: 'gmail_enviar', description: 'Envía un correo. Una persona lo aprueba antes', schema: redaccion }),
    tool(async (a) => {
      const c = await leer(a.id, 'metadata')
      if (!pedirAprobacion(`Modificar un correo: ${a.cambio.replaceAll('_', ' ')}`, ficha(c))) return RECHAZADO
      await google(`${API}/messages/${a.id}/modify`, enviarJson('POST', CAMBIOS[a.cambio]))
      return 'Correo modificado.'
    }, { name: 'gmail_modificar', description: 'Archiva, marca o destaca un correo. Una persona lo aprueba antes', schema: z.object({ id, cambio: z.enum(['archivar', 'marcar_leido', 'marcar_no_leido', 'destacar']) }) }),
    tool(async (a) => {
      const c = await leer(a.id, 'metadata')
      if (!pedirAprobacion('Mover un correo a la papelera', ficha(c))) return RECHAZADO
      await google(`${API}/messages/${a.id}/trash`, { method: 'POST' })
      return 'Correo movido a la papelera.'
    }, { name: 'gmail_borrar', description: 'Mueve un correo a la papelera. Una persona lo aprueba antes', schema: z.object({ id }) }),
  ]
  return [...lectura, ...(permiso === 'leer' ? [] : creacion), ...(permiso === 'todo' ? cambios : [])]
}
