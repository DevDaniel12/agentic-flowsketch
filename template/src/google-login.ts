// Conecta tu cuenta de Google. Abre un enlace en tu navegador y guarda la sesión solo en este equipo.
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { CodeChallengeMethod } from 'google-auth-library'
import { clienteGoogle, codigoDe, guardarSesion } from './lib/google.ts'
import { PERMISOS } from './lib/permisos.ts'

const MINUTOS = 5
const servidor = createServer()

function terminar(error?: string): void {
  clearTimeout(limite)
  if (error) {
    console.error(`\nNo se conectó la cuenta. ${error}`)
    process.exitCode = 1
  } else console.log('\nCuenta conectada. La sesión está en .credenciales/google.json: no compartas ese archivo.')
  servidor.close()
}
const limite = setTimeout(() => {
  terminar(`Pasaron ${MINUTOS} minutos sin respuesta. Vuelve a ejecutar: npm run google`)
  servidor.closeAllConnections()
}, MINUTOS * 60_000)

/** Cambia el código de Google por la sesión y la guarda. Devuelve el motivo si no se pudo. */
async function conectar(datos: URLSearchParams): Promise<string | undefined> {
  const codigo = datos.get('code')
  if (!codigo) {
    return datos.get('error') === 'access_denied'
      ? 'Cancelaste el permiso, o tu cuenta no está entre los usuarios de prueba.'
      : 'Google no dio acceso. Revisa la configuración de tu proyecto de Google Cloud.'
  }
  let tokens
  try {
    tokens = (await cliente.getToken({ code: codigo, codeVerifier })).tokens
  } catch (error) {
    return `Google no aceptó la conexión (${codigoDe(error)}). Revisa GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en .env.`
  }
  const dados = tokens.scope?.split(' ') ?? []
  if (!PERMISOS.every((p) => dados.includes(p))) return 'Faltó marcar algún permiso. Vuelve a ejecutar npm run google y márcalos todos.'
  if (!tokens.refresh_token) return 'Google no entregó una sesión duradera. Vuelve a ejecutar: npm run google'
  try {
    await guardarSesion(tokens)
  } catch {
    return 'No se pudo escribir en la carpeta .credenciales.'
  }
}

let usado = false
servidor.on('request', async (peticion, respuesta) => {
  const responder = (estadoHttp: number, texto: string) =>
    respuesta.writeHead(estadoHttp, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' }).end(texto)
  const [ruta, consulta] = (peticion.url ?? '').split('?')
  const datos = new URLSearchParams(consulta)
  // Otra página o programa que no conozca `estado` no puede terminar ni alterar la conexión.
  if (peticion.method !== 'GET' || ruta !== '/' || datos.get('state') !== estado || usado) return void responder(400, 'Este enlace no es válido.')
  usado = true
  // La espera era por la persona; la conexión con Google tiene su propio límite.
  clearTimeout(limite)
  const error = await conectar(datos)
  if (error) responder(400, 'No se pudo conectar. Mira la terminal.')
  else responder(200, 'Cuenta conectada. Ya puedes cerrar esta ventana y volver a la terminal.')
  terminar(error)
})

const estado = randomBytes(24).toString('hex')
let cliente: ReturnType<typeof clienteGoogle>
let codeVerifier: string
try {
  await new Promise<void>((listo, fallo) => servidor.once('error', fallo).listen(0, '127.0.0.1', listo))
  cliente = clienteGoogle(`http://127.0.0.1:${(servidor.address() as AddressInfo).port}`)
  const pkce = await cliente.generateCodeVerifierAsync()
  codeVerifier = pkce.codeVerifier
  console.log('Abre este enlace para conectar tu cuenta. Para cancelar, pulsa Ctrl+C.\n')
  console.log(cliente.generateAuthUrl({
    access_type: 'offline', prompt: 'consent', scope: PERMISOS, state: estado,
    code_challenge: pkce.codeChallenge, code_challenge_method: CodeChallengeMethod.S256,
  }))
} catch (error) {
  terminar((error as Error).message)
}
