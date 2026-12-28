// Decide qué direcciones de internet son públicas. Lo usan el navegador y la lectura de enlaces.
import dns from 'node:dns/promises'
import net from 'node:net'

const PRIVADAS = new net.BlockList()
for (const red of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24',
  '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4', '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20']) {
  const [ip, bits] = red.split('/')
  PRIVADAS.addSubnet(ip!, Number(bits), ip!.includes(':') ? 'ipv6' : 'ipv4')
}
const PUBLICAS_V6 = new net.BlockList()
PUBLICAS_V6.addSubnet('2000::', 3, 'ipv6')
export type Ip = { address: string; family: number }
const esPublica = ({ address, family }: Ip) => (family === 4 ? !PRIVADAS.check(address, 'ipv4') : PUBLICAS_V6.check(address, 'ipv6') && !PRIVADAS.check(address, 'ipv6'))

/**
 * Las direcciones IP de un sitio público. Una lista vacía si no se permite, y nada si no se encuentra el sitio.
 * `URL` ya convierte a la forma normal las IPv4 en decimal, octal o hexadecimal.
 */
export async function revisarDireccion(direccion: string): Promise<Ip[] | undefined> {
  if (!URL.canParse(direccion)) return []
  const { protocol, hostname, username, password } = new URL(direccion)
  const sitio = hostname.replace(/\.$/, '')
  if (!['http:', 'https:'].includes(protocol) || username || password || sitio.startsWith('[') || !sitio.includes('.')) return []
  if (/\.(localhost|local|internal|lan|home|home\.arpa)$/.test(sitio)) return []
  const ips: Ip[] | undefined = net.isIPv4(sitio) ? [{ address: sitio, family: 4 }] : await dns.lookup(sitio, { all: true }).catch(() => undefined)
  return ips?.every(esPublica) === false ? [] : ips
}
export const ipsPublicas = async (direccion: string): Promise<Ip[]> => (await revisarDireccion(direccion)) ?? []
export const direccionPermitida = async (direccion: string): Promise<boolean> => (await ipsPublicas(direccion)).length > 0

/** Hace que una conexión use las IP ya revisadas, para que el sitio no pueda cambiarlas entre la revisión y la conexión. */
export const fijarIps = (ips: Ip[]) => ((_sitio, opciones, listo) => (opciones.all ? listo(null, ips) : listo(null, ips[0]!.address, ips[0]!.family))) as net.LookupFunction
