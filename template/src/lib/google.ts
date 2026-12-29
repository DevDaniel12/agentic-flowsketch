import { writeSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { OAuth2Client, type Credentials } from 'google-auth-library'
import { enLinea } from './aprobacion.ts'

const ARCHIVO = path.resolve(import.meta.dirname, '../../.credenciales/google.json')
const ESPERA = 60_000
const AVISO_PESO = 1_000_000_000

/** `dudoso` indica que Google pudo recibir la petición aunque no llegara su respuesta. */
class FalloGoogle extends Error {
  dudoso: boolean
  constructor(mensaje: string, dudoso = false) {
    super(mensaje)
    this.dudoso = dudoso
  }
}

export function clienteGoogle(redireccion?: string): OAuth2Client {
  const clientId = process.env.GOOGLE_CLIENT_ID
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET
  if (!clientId || !clientSecret) throw new FalloGoogle('Faltan GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en el archivo .env.')
  return new OAuth2Client({ clientId, clientSecret, redirectUri: redireccion, transporterOptions: { timeout: ESPERA, fetchImplementation: (...a: Parameters<typeof fetch>) => fetch(...a) } })
}

export async function guardarSesion(credenciales: Credentials): Promise<void> {
  await mkdir(path.dirname(ARCHIVO), { recursive: true, mode: 0o700 })
  await writeFile(ARCHIVO, JSON.stringify(credenciales), { mode: 0o600 })
}

/** El código de un error de la conexión con Google. No usa su mensaje, que podría incluir datos de la sesión. */
export function codigoDe(error: unknown): string {
  const codigo = (error as { response?: { data?: { error?: unknown } } })?.response?.data?.error
  return typeof codigo === 'string' && /^\w{1,60}$/.test(codigo) ? codigo : 'sin respuesta válida'
}

let cliente: OAuth2Client | undefined

async function llave(): Promise<string> {
  if (!cliente) {
    const guardado = await readFile(ARCHIVO, 'utf8').catch(() => { throw new FalloGoogle('Falta conectar tu cuenta de Google. Ejecuta: npm run google') })
    const nuevo = clienteGoogle()
    try { nuevo.setCredentials(JSON.parse(guardado) as Credentials) } catch { throw new FalloGoogle('No pude leer la sesión de Google guardada. Ejecuta: npm run google') }
    cliente = nuevo
  }
  try {
    return (await cliente.getAccessToken()).token!
  } catch (error) {
    const codigo = codigoDe(error)
    throw new FalloGoogle(codigo === 'invalid_grant'
      ? 'La sesión de Google caducó o se retiró el acceso. Ejecuta: npm run google'
      : `No se pudo renovar la sesión de Google (${codigo}). Revisa tu conexión y los datos de .env, o ejecuta: npm run google`)
  }
}

function explicar(estado: number, cuerpo: string): string {
  const motivos = [...cuerpo.matchAll(/"reason":\s*"(\w+)"/g)].map((m) => m[1]!)
  const hay = (...m: string[]) => m.some((x) => motivos.includes(x))
  if (hay('exportSizeLimitExceeded')) return 'El documento es demasiado grande para leerlo.'
  if (hay('storageQuotaExceeded')) return 'No queda espacio en tu cuenta de Google.'
  if (estado === 429 || motivos.some((m) => /LimitExceeded$|RATE_LIMIT/.test(m))) return 'Has llegado a un límite de uso. Espera unos minutos y vuelve a intentarlo.'
  if (estado === 401) return 'La sesión no es válida o caducó. Ejecuta: npm run google'
  if (hay('accessNotConfigured', 'SERVICE_DISABLED')) return 'Falta activar esta API en tu proyecto de Google Cloud. Si acabas de activarla, espera unos minutos.'
  if (hay('insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT')) return 'La sesión no tiene los permisos que necesita este flujo. Ejecuta: npm run google'
  if (estado === 403) return 'Tu cuenta no tiene permiso para hacer esto, o lo bloquea su administrador.'
  if (estado === 404) return 'El elemento no existe o tu cuenta no puede verlo.'
  if (estado >= 500) return 'Es un fallo temporal de Google. Prueba más tarde.'
  return `No aceptó la petición: ${enLinea(cuerpo.match(/"message":\s*"([^"]*)"/)?.[1] ?? 'sin motivo').slice(0, 300)}`
}

/** Lo que responde Google. Si pesa más de 1 GB se avisa y se lee igual. */
async function leerTodo(respuesta: Response, alDato?: () => void): Promise<Buffer<ArrayBuffer>> {
  const trozos: Uint8Array[] = []
  let total = 0
  for await (const t of respuesta.body ?? []) {
    alDato?.()
    total += t.length
    trozos.push(t)
  }
  if (total > AVISO_PESO) console.warn(`Aviso: el archivo de Google pesa ${(total / 1_000_000_000).toFixed(1)} GB. Se lee igual.`)
  return Buffer.concat(trozos)
}

async function pedir(url: string, opciones: RequestInit): Promise<Response> {
  const token = await llave()
  const corte = new AbortController()
  let idle: ReturnType<typeof setTimeout>
  const armar = () => { clearTimeout(idle); idle = setTimeout(() => corte.abort(), ESPERA) }
  armar()
  try {
    const respuesta = await fetch(url, { ...opciones, headers: { ...opciones.headers, Authorization: `Bearer ${token}` }, signal: corte.signal })
    // El tiempo corre solo mientras no llegan datos: un archivo grande puede tardar.
    const datos = await leerTodo(respuesta, armar)
    if (respuesta.ok) return new Response(datos)
    throw new FalloGoogle(`Google respondió ${respuesta.status}. ${explicar(respuesta.status, new TextDecoder().decode(datos))}`, respuesta.status >= 500)
  } catch (error) {
    if (error instanceof FalloGoogle) throw error
    throw new FalloGoogle((error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError' ? 'Google tardó demasiado en responder.' : 'No se pudo hablar con Google. Revisa tu conexión.', true)
  } finally {
    clearTimeout(idle!)
  }
}

const lecturaGoogle = (opciones: RequestInit) => !opciones.method || String(opciones.method).toUpperCase() === 'GET'
const temporalGoogle = (error: unknown) => error instanceof FalloGoogle && (error.dudoso || /temporal|límite de uso|tardó demasiado|No se pudo hablar/.test(error.message))

/** Una petición a Google. Las lecturas se reintentan si el fallo es pasajero. Un envío o un cambio nunca se repite solo. */
export async function google(url: string, opciones: RequestInit = {}): Promise<Response> {
  const intentos = lecturaGoogle(opciones) ? 3 : 1
  let ultimo: unknown
  for (let i = 0; i < intentos; i++) {
    try {
      return await pedir(url, opciones)
    } catch (error) {
      ultimo = error
      if (i === intentos - 1 || !temporalGoogle(error)) {
        console.error(`\nAviso: ${(error as Error).message}`)
        throw error
      }
      await new Promise((listo) => setTimeout(listo, 400 * (i + 1)))
    }
  }
  throw ultimo
}

const dudas: string[] = []

/** Lo que se añade a una aprobación si una acción anterior quedó sin confirmar. */
export const advertencia = () =>
  dudas.length ? `ATENCIÓN: no se sabe si esto ya se hizo: ${dudas.join('; ')}. Compruébalo antes de aprobar.\n\n` : ''

/** Hace un cambio una sola vez, lo anota en la terminal y devuelve a la IA qué pasó. */
export async function cambiar(accion: string, url: string, opciones: RequestInit): Promise<string> {
  let respuesta: Response
  const duda = `No se sabe si se hizo: ${accion}. Compruébalo en tu cuenta antes de repetirlo.`
  // Ctrl+C puede cerrar el programa cuando Google ya recibió la petición.
  const alSalir = () => { writeSync(2, `\n${duda}\n`) }
  process.once('exit', alSalir)
  try {
    respuesta = await google(url, opciones)
  } catch (error) {
    const { message, dudoso } = error as FalloGoogle
    if (!dudoso) return `No se hizo. ${message}`
    dudas.push(accion)
    console.error(duda)
    return `${message} No se sabe si la acción se hizo. No la repitas: di a la persona que lo compruebe en su cuenta.`
  } finally {
    process.off('exit', alSalir)
  }
  console.log(`\nHecho: ${accion}`)
  const { webViewLink } = (await respuesta.json().catch(() => ({}))) as { webViewLink?: string }
  return webViewLink ? `Hecho. Enlace: ${webViewLink}` : 'Hecho.'
}

export const enviarJson = (metodo: string, cuerpo: unknown): RequestInit => ({ method: metodo, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
