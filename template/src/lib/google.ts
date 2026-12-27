import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { OAuth2Client, type Credentials } from 'google-auth-library'

const ARCHIVO = path.resolve(import.meta.dirname, '../../.credenciales/google.json')

export function clienteGoogle(redireccion?: string): OAuth2Client {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) throw new Error('Faltan GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en el archivo .env.')
  return new OAuth2Client({ clientId, clientSecret, redirectUri: redireccion })
}

export async function guardarSesion(credenciales: Credentials): Promise<void> {
  await mkdir(path.dirname(ARCHIVO), { recursive: true })
  await writeFile(ARCHIVO, JSON.stringify(credenciales), { mode: 0o600 })
}

let cliente: OAuth2Client | undefined

export async function google(url: string, opciones: RequestInit = {}): Promise<Response> {
  if (!cliente) {
    const guardado = await readFile(ARCHIVO, 'utf8').catch(() => { throw new Error('Falta conectar tu cuenta de Google. Ejecuta: npm run google') })
    const nuevo = clienteGoogle()
    nuevo.setCredentials(JSON.parse(guardado))
    cliente = nuevo
  }
  const { token } = await cliente.getAccessToken()
  const respuesta = await fetch(url, { ...opciones, headers: { ...opciones.headers, Authorization: `Bearer ${token}` } })
  if (!respuesta.ok) {
    const cuerpo = (await respuesta.text()).slice(0, 500)
    throw new Error(`Google respondió ${respuesta.status}. ${respuesta.status === 401 || respuesta.status === 403 ? 'Revisa los permisos y vuelve a ejecutar: npm run google. ' : ''}${cuerpo}`)
  }
  return respuesta
}

export const enviarJson = (metodo: string, cuerpo: unknown): RequestInit => ({ method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
