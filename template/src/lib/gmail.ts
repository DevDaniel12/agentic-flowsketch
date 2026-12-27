import type { StructuredToolInterface } from '@langchain/core/tools'
import { tool } from 'langchain'
import { z } from 'zod'
import { acortar, citar, enLinea, pedirAprobacion, RECHAZADO } from './aprobacion.ts'
import { advertencia, cambiar, enviarJson, google } from './google.ts'
import { comoDatos } from './herramienta.ts'
import { textoDeHtml } from './html.ts'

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

const leer = async (correo: string, formato = 'full') => (await (await google(`${API}/messages/${correo}?format=${formato}`)).json()) as Correo
const CAMPOS = { De: 'From', Para: 'To', CC: 'Cc', Fecha: 'Date', Asunto: 'Subject' }
const ficha = (c: Correo, max = Infinity) => Object.entries(CAMPOS).map(([etiqueta, nombre]) => [etiqueta, acortar(enLinea(cabecera(c, nombre)), max)]).filter(([, valor]) => valor).map((x) => x.join(': ')).join('\n')

// Solo direcciones, sin nombres: un nombre como «jefe@empresa.com» delante de otra dirección engañaría a quien aprueba.
const DIRECCION = String.raw`[\w.!#$%&'*+/=?^{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+`
const direcciones = z.string().regex(new RegExp(`^ *${DIRECCION}(?: *, *${DIRECCION})* *$`), 'Escribe solo direcciones de correo separadas por comas, sin nombres')
const redaccion = z.object({
  para: direcciones.describe('Direcciones separadas por comas, sin nombres'),
  cc: direcciones.optional().describe('Direcciones en copia'),
  cco: direcciones.optional().describe('Direcciones en copia oculta'),
  asunto: z.string(),
  texto: z.string(),
  respondeA: id.optional().describe('Id del correo al que se responde, si es una respuesta'),
})
type Redaccion = z.infer<typeof redaccion>

const separar = (lista: string) => lista.split(',').map((d) => d.trim())
const original = async (r: Redaccion) => (r.respondeA ? await leer(r.respondeA, 'metadata') : undefined)

function componer(r: Redaccion, anterior?: Correo): { raw: string; threadId?: string } {
  // Del correo ajeno solo se copia su identificador, para que no pueda colar cabeceras como Bcc.
  const referencia = anterior && cabecera(anterior, 'Message-ID').match(/<[^<>\s]+>/)?.[0]
  const destino = (nombre: string, lista?: string) => (lista ? [`${nombre}: ${separar(lista).join(',\r\n ')}`] : [])
  const lineas = [
    ...destino('To', r.para), ...destino('Cc', r.cc), ...destino('Bcc', r.cco),
    // En trozos porque cada palabra codificada admite 75 caracteres.
    `Subject: ${(r.asunto.replace(/\s+/g, ' ').trim().match(/.{1,11}/gu) ?? []).map((t) => `=?UTF-8?B?${Buffer.from(t).toString('base64')}?=`).join('\r\n ')}`,
    ...(referencia ? [`In-Reply-To: ${referencia}`, `References: ${referencia}`] : []),
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '',
    Buffer.from(r.texto).toString('base64').replace(/.{76}/g, '$&\r\n'),
  ]
  return { raw: Buffer.from(lineas.join('\r\n')).toString('base64url'), ...(anterior ? { threadId: anterior.threadId } : {}) }
}

const resumen = (r: Redaccion, anterior?: Correo) => [
  `Para: ${separar(r.para).join(', ')}`,
  ...(r.cc ? [`CC: ${separar(r.cc).join(', ')}`] : []),
  ...(r.cco ? [`CCO (copia oculta): ${separar(r.cco).join(', ')}`] : []),
  `Asunto: ${enLinea(r.asunto)}`,
  ...(anterior ? ['', 'Responde a este correo:', ...ficha(anterior).split('\n').map((l) => `  ${l}`)] : []),
  '', 'Texto:', citar(r.texto),
].join('\n')

const CAMBIOS = {
  archivar: { titulo: 'Archivar un correo', etiquetas: { removeLabelIds: ['INBOX'] } },
  marcar_leido: { titulo: 'Marcar un correo como leído', etiquetas: { removeLabelIds: ['UNREAD'] } },
  marcar_no_leido: { titulo: 'Marcar un correo como no leído', etiquetas: { addLabelIds: ['UNREAD'] } },
  destacar: { titulo: 'Destacar un correo', etiquetas: { addLabelIds: ['STARRED'] } },
} as const

export function gmail(permiso: 'leer' | 'crear' | 'todo'): StructuredToolInterface[] {
  const lectura = [
    tool(async ({ consulta, maximo }) => {
      const datos = (await (await google(`${API}/messages?${new URLSearchParams({ q: consulta, maxResults: String(maximo) })}`)).json()) as { messages?: { id: string }[] }
      if (!datos.messages?.length) return 'No hay correos que coincidan.'
      const leidos = await Promise.allSettled(datos.messages.map((m) => leer(m.id, 'metadata')))
      const correos = leidos.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
      const faltan = leidos.length - correos.length
      // Cada dato se acorta para que un correo no deje fuera a los demás.
      return `${faltan ? `No se pudieron leer ${faltan} de ${leidos.length} correos.\n` : ''}${correos.length ? comoDatos(correos.map((c) => `Id: ${c.id}\n${ficha(c, 150)}\nInicio: ${acortar(enLinea(c.snippet ?? ''), 200)}`).join('\n\n')) : ''}`
    }, { name: 'gmail_buscar', description: 'Busca correos con la sintaxis de Gmail, por ejemplo: from:ana newer_than:7d', schema: z.object({ consulta: z.string(), maximo: z.number().int().min(1).max(20).default(10) }) }),
    tool(async (a) => {
      const c = await leer(a.id)
      const texto = cuerpo(c.payload, 'text/plain').trim() || textoDeHtml(cuerpo(c.payload, 'text/html'))
      return `${texto ? '' : 'Este correo no tiene texto que se pueda leer; puede ser una imagen o un adjunto.\n'}${comoDatos(`${ficha(c, 1000)}\n\n${texto}`)}`
    }, { name: 'gmail_leer', description: 'Lee un correo completo', schema: z.object({ id }) }),
  ]
  const creacion = [
    tool(async (r) => {
      const message = componer(r, await original(r))
      return cambiar(`crear el borrador «${enLinea(r.asunto)}»`, `${API}/drafts`, enviarJson('POST', { message }))
    }, { name: 'gmail_crear_borrador', description: 'Crea un borrador sin enviarlo', schema: redaccion }),
  ]
  const cambios = [
    tool(async (r) => {
      const anterior = await original(r)
      if (!pedirAprobacion(anterior ? 'Enviar una respuesta a un correo' : 'Enviar un correo nuevo', advertencia() + resumen(r, anterior))) return RECHAZADO
      return cambiar(`enviar el correo «${enLinea(r.asunto)}» a ${separar(r.para).join(', ')}`, `${API}/messages/send`, enviarJson('POST', componer(r, anterior)))
    }, { name: 'gmail_enviar', description: 'Envía un correo. Una persona lo aprueba antes', schema: redaccion }),
    tool(async (a) => {
      const c = await leer(a.id, 'metadata')
      const { titulo, etiquetas } = CAMBIOS[a.cambio]
      if (!pedirAprobacion(titulo, advertencia() + ficha(c))) return RECHAZADO
      return cambiar(`${titulo.toLowerCase()}: «${enLinea(cabecera(c, 'Subject'))}»`, `${API}/messages/${a.id}/modify`, enviarJson('POST', etiquetas))
    }, { name: 'gmail_modificar', description: 'Archiva, marca o destaca un correo. Una persona lo aprueba antes', schema: z.object({ id, cambio: z.enum(['archivar', 'marcar_leido', 'marcar_no_leido', 'destacar']) }) }),
    tool(async (a) => {
      const c = await leer(a.id, 'metadata')
      if (!pedirAprobacion('Mover un correo a la papelera', advertencia() + ficha(c))) return RECHAZADO
      return cambiar(`mover a la papelera el correo «${enLinea(cabecera(c, 'Subject'))}»`, `${API}/messages/${a.id}/trash`, { method: 'POST' })
    }, { name: 'gmail_borrar', description: 'Mueve un correo a la papelera. Una persona lo aprueba antes', schema: z.object({ id }) }),
  ]
  return [...lectura, ...(permiso === 'leer' ? [] : creacion), ...(permiso === 'todo' ? cambios : [])]
}
