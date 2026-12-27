// Conecta tu cuenta de Google. Abre un enlace en tu navegador y guarda la sesión solo en este equipo.
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { CodeChallengeMethod } from 'google-auth-library'
import { clienteGoogle, guardarSesion } from './lib/google.ts'
import { PERMISOS } from './lib/permisos.ts'

const servidor = createServer()
await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo))
const cliente = clienteGoogle(`http://127.0.0.1:${(servidor.address() as AddressInfo).port}`)
const estado = randomBytes(24).toString('hex')
const { codeVerifier, codeChallenge } = await cliente.generateCodeVerifierAsync()

console.log('Abre este enlace para conectar tu cuenta:\n')
console.log(cliente.generateAuthUrl({
  access_type: 'offline', prompt: 'consent', scope: PERMISOS, state: estado,
  code_challenge: codeChallenge, code_challenge_method: CodeChallengeMethod.S256,
}))

servidor.on('request', async (peticion, respuesta) => {
  const datos = new URL(peticion.url ?? '/', 'http://127.0.0.1').searchParams
  respuesta.setHeader('Content-Type', 'text/plain; charset=utf-8')
  if (datos.get('state') !== estado) return void respuesta.writeHead(400).end('Este enlace no es válido.')
  try {
    const codigo = datos.get('code')
    if (!codigo) throw new Error(`Google no dio acceso: ${datos.get('error') ?? 'sin motivo'}`)
    const { tokens } = await cliente.getToken({ code: codigo, codeVerifier })
    await guardarSesion(tokens)
    respuesta.end('Cuenta conectada. Ya puedes cerrar esta ventana.')
    console.log('\nCuenta conectada.')
  } catch (error) {
    respuesta.writeHead(500).end('No se pudo conectar. Mira la terminal.')
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
  servidor.close()
})
