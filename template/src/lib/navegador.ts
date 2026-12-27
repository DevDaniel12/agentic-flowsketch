import dns from 'node:dns/promises'
import { mkdtempSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { StructuredToolInterface } from '@langchain/core/tools'
import { MCPAdapter } from '@langchain/mcp-adapters'
import { tool } from 'langchain'
import { z } from 'zod'
import { acortar, enLinea as unaLinea, pedirAprobacion, RECHAZADO } from './aprobacion.ts'
import { comoDatos } from './herramienta.ts'

const NO_PERMITIDA = 'Solo se pueden abrir páginas públicas con http o https. Esta dirección no lo es, o el sitio no existe.'
const FUERA = 'La página no se pudo abrir o llevó a una dirección que no es pública. Se salió de ella y su contenido no se entrega.'
const HECHA = 'La acción se envió y pudo hacerse, pero no se ve el resultado. No la repitas: pide a la persona que lo compruebe.\n'
const COLGADA = 'La página dejó el navegador sin responder o es demasiado grande, así que se cerró. No abras esa página otra vez. Para seguir, abre otra dirección.'

// ── Direcciones ──

const PRIVADAS = new net.BlockList()
for (const red of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24',
  '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4', '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20']) {
  const [ip, bits] = red.split('/')
  PRIVADAS.addSubnet(ip!, Number(bits), ip!.includes(':') ? 'ipv6' : 'ipv4')
}
const PUBLICAS_V6 = new net.BlockList()
PUBLICAS_V6.addSubnet('2000::', 3, 'ipv6')
type Ip = { address: string; family: number }
const esPublica = ({ address, family }: Ip) => (family === 4 ? !PRIVADAS.check(address, 'ipv4') : PUBLICAS_V6.check(address, 'ipv6') && !PRIVADAS.check(address, 'ipv6'))

/** Las direcciones IP de un sitio público, o una lista vacía si no se permite. `URL` ya convierte a la forma normal las IPv4 en decimal, octal o hexadecimal. */
async function ipsPublicas(direccion: string): Promise<Ip[]> {
  if (!URL.canParse(direccion)) return []
  const { protocol, hostname, username, password } = new URL(direccion)
  const sitio = hostname.replace(/\.$/, '')
  if (!['http:', 'https:'].includes(protocol) || username || password || sitio.startsWith('[') || !sitio.includes('.')) return []
  if (/\.(localhost|local|internal|lan|home|home\.arpa)$/.test(sitio)) return []
  const ips: Ip[] = net.isIPv4(sitio) ? [{ address: sitio, family: 4 }] : await dns.lookup(sitio, { all: true }).catch(() => [])
  return ips.every(esPublica) ? ips : []
}
export const direccionPermitida = async (direccion: string): Promise<boolean> => (await ipsPublicas(direccion)).length > 0

/**
 * Las páginas que abre el navegador pasan por aquí, también las redirecciones, los enlaces y los marcos.
 * Se conecta a las mismas IP que revisó, para que un sitio no pueda cambiarlas entre la revisión y la conexión.
 */
async function abrirFiltro(): Promise<{ puerto: number; cerrar: () => void }> {
  const fija = (ips: Ip[]) => ((_sitio, opciones, listo) => (opciones.all ? listo(null, ips) : listo(null, ips[0]!.address, ips[0]!.family))) as net.LookupFunction
  const conexiones = new Set<net.Socket>()
  const seguir = (c: net.Socket) => { conexiones.add(c); c.on('close', () => conexiones.delete(c)) }
  // Son de cada conexión y no se copian. Además, un sitio puede mandarlas mal para que `writeHead` falle.
  const propias = /^(connection|keep-alive|proxy-.*|te|trailer|transfer-encoding|upgrade)$/i
  const copiar = (h: http.IncomingHttpHeaders) => Object.fromEntries(Object.entries(h).filter(([k]) => !propias.test(k)))
  const servidor = http.createServer(async (peticion, respuesta) => {
    const ips = await ipsPublicas(peticion.url ?? '')
    // El navegador pudo cancelar mientras se buscaba el sitio.
    if (respuesta.destroyed) return
    if (!ips.length) return void respuesta.writeHead(403).end()
    const { hostname, port, pathname, search } = new URL(peticion.url!)
    const salida = http.request({ hostname, port: port || 80, path: pathname + search, method: peticion.method, headers: copiar(peticion.headers), lookup: fija(ips) }, (r) => {
      r.on('error', () => respuesta.destroy())
      try {
        respuesta.writeHead(r.statusCode!, copiar(r.headers))
        r.pipe(respuesta)
      } catch {
        // Una respuesta mal hecha no puede cerrar el programa.
        r.destroy()
        respuesta.destroy()
      }
    })
    salida.on('socket', seguir)
    salida.on('error', () => respuesta.destroy())
    respuesta.on('close', () => salida.destroy())
    peticion.pipe(salida)
  })
  servidor.on('connect', async (peticion, cliente, resto) => {
    cliente.on('error', () => cliente.destroy())
    const destino = `https://${peticion.url}`
    const ips = await ipsPublicas(destino)
    if (cliente.destroyed) return
    if (!ips.length) return void cliente.end('HTTP/1.1 403 Forbidden\r\n\r\n')
    const { hostname, port } = new URL(destino)
    const remoto = net.connect({ host: hostname, port: Number(port || 443), lookup: fija(ips) }, () => {
      cliente.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      remoto.write(resto)
      remoto.pipe(cliente)
      cliente.pipe(remoto)
    })
    seguir(remoto)
    remoto.on('error', () => cliente.destroy())
    remoto.on('close', () => cliente.destroy())
    cliente.on('close', () => remoto.destroy())
  })
  servidor.on('connection', seguir)
  await new Promise<void>((listo, fallar) => { servidor.once('error', fallar); servidor.listen(0, '127.0.0.1', listo) })
  return { puerto: (servidor.address() as AddressInfo).port, cerrar: () => { servidor.close(); for (const c of conexiones) c.destroy() } }
}

// ── Navegador ──

let alCerrar: (() => unknown)[] = []
let abierto: Promise<StructuredToolInterface[]> | undefined
/** Lo que se mostró en cada aprobación pendiente. Al aprobar, la herramienta se ejecuta otra vez desde el principio y lo compara. */
const pendientes = new Map<string, Elemento>()

export async function cerrarNavegador(): Promise<void> {
  const pasos = alCerrar.reverse()
  alCerrar = []
  abierto = undefined
  pendientes.clear()
  const fallos = []
  for (const paso of pasos) try { await paso() } catch (error) { fallos.push(error) }
  if (fallos.length) throw fallos[0]
}

async function abrirNavegador(): Promise<StructuredToolInterface[]> {
  const filtro = await abrirFiltro()
  alCerrar.push(filtro.cerrar)
  // Aquí van las descargas y registros del navegador. Se borra al terminar.
  const carpeta = mkdtempSync(path.join(os.tmpdir(), 'flujo-web-'))
  // Ctrl+C puede terminar el programa mientras el navegador se abre.
  const alSalir = () => { try { rmSync(carpeta, { recursive: true, force: true }) } catch { /* El navegador aún la usa. */ } }
  process.once('exit', alSalir)
  alCerrar.push(async () => { await rm(carpeta, { recursive: true, force: true, maxRetries: 5 }); process.off('exit', alSalir) })
  const nuevo = new MCPAdapter({
    servers: {
      web: {
        command: process.execPath,
        args: [path.resolve(import.meta.dirname, '../../node_modules/@playwright/mcp/cli.js'), '--browser', 'chrome', '--isolated', '--proxy-server', `http://127.0.0.1:${filtro.puerto}`,
          '--no-webmcp', '--snapshot-mode', 'none', '--codegen', 'none', '--output-dir', carpeta, '--timeout-navigation', '20000'],
      },
    },
  })
  alCerrar.push(() => nuevo.close())
  const todas = await nuevo.listTools()
  // Lista cerrada: el servidor ofrece más acciones, como ejecutar código o subir archivos, y aquí no se usan.
  for (const nombre of ['browser_navigate', 'browser_snapshot', 'browser_handle_dialog', 'browser_click', 'browser_type']) {
    if (!todas.some((t) => t.name === `web_${nombre}`)) throw new Error(`El navegador no ofrece ${nombre}. Revisa la versión de @playwright/mcp.`)
  }
  return todas
}

type Pagina = { url: string; titulo: string; arbol: string; pestanas: boolean }
type Elemento = { url: string; huella: string; detalle: string }

// El texto de la página va siempre entre comillas o en una sola línea: no puede imitar estos encabezados.
function leerCaptura(texto: string): Pagina | undefined {
  const m = /^(### Open tabs\n(?:- [^\n]*\n)+)?### Page\n- Page URL: ([^\n]*)\n(?:- Page Title: ([^\n]*)\n)?(?:- [^\n]*\n)*### Snapshot[^\n]*\n```yaml\n([\s\S]*?)\n?```(?:\n|$)/.exec(texto)
  return m ? { url: m[2]!, titulo: m[3] ?? '', arbol: m[4]!, pestanas: !!m[1] } : undefined
}

/** Se recorta antes de limpiar: con un texto enorme, limpiarlo entero dejaría parado el programa. */
const enLinea = (t: string, max = 300) => {
  const linea = unaLinea(t.slice(0, max * 4))
  return t.length > max * 4 && linea.length <= max ? `${linea}…` : acortar(linea, max)
}
const ROLES: Record<string, string> = { button: 'botón', link: 'enlace', textbox: 'campo de texto', searchbox: 'campo de búsqueda', checkbox: 'casilla', combobox: 'lista' }

/** Busca un elemento en la captura por su referencia. Si no hay uno solo, o nada dice qué es, devuelve undefined. */
function buscarElemento({ url, arbol }: Pagina, ref: string): Elemento | undefined {
  const lineas = arbol.split('\n')
  const hallados = lineas.flatMap((linea, i) => {
    const m = /^( *)- (?:'((?:[^']|'')*)'|([a-z]+(?: "(?:[^"\\]|\\.)*")?(?: \[[^\]]*\])*))(?::(?: (.*))?)?$/s.exec(linea)
    const clave = /^([a-z]+)(?: ("(?:[^"\\]|\\.)*"))?((?: \[[^\]]*\])*)$/s.exec(m?.[2]?.replaceAll("''", "'") ?? m?.[3] ?? '')
    if (!m || !clave?.[3]!.includes(` [ref=${ref}]`)) return []
    const fin = lineas.findIndex((l, j) => j > i && !l.startsWith(`${m[1]}  `))
    const dentro = lineas.slice(i + 1, fin < 0 ? undefined : fin)
    // Los elementos que lo contienen, del más cercano al más lejano, con sus datos.
    let sangria = m[1]!.length
    const padres: { linea: string; dato: (clave: string) => string | undefined }[] = []
    for (let j = i - 1; j >= 0; j--) {
      const propia = lineas[j]!.search(/\S/)
      if (propia < 0 || propia >= sangria) continue
      sangria = propia
      const hijos = `${' '.repeat(propia)}  `
      padres.push({ linea: lineas[j]!, dato: (clave) => {
        for (let k = j + 1; lineas[k]?.startsWith(hijos); k++) if (lineas[k]!.startsWith(`${hijos}- /${clave}: `)) return lineas[k]!.slice(hijos.length + clave.length + 5)
      } })
    }
    const marcos = padres.filter((p) => /^ *- '?iframe\b/.test(p.linea)).map((p) => p.dato('baseURI') ?? 'dirección desconocida')
    // Pulsar una imagen o un texto dentro de un enlace sigue el enlace.
    const destino = dentro.find((l) => l.startsWith(`${m[1]}  - /url: `))?.trim().slice('- /url: '.length) ?? padres.find((p) => /^ *- '?link\b/.test(p.linea))?.dato('url')
    const texto = [m[4] ?? '', ...dentro.filter((l) => !/^ *- \/(url|baseURI): /.test(l)).map((l) => l.trim().replace(/^- (text: )?/, ''))].filter(Boolean).join(' · ').replace(/ \[(ref|cursor)=\w+\]/g, '')
    return [{ marcos, rol: clave[1]!, nombre: clave[2] ?? '', texto, destino, huella: [...marcos, destino, linea, ...dentro].join('\n').replaceAll(' [active]', '') }]
  })
  const [e] = hallados
  if (!e || hallados.length > 1 || (!e.nombre && !e.texto && !e.destino)) return undefined
  // La captura acorta los enlaces según la base que declara cada marco. La de la página principal no la da.
  const completo = e.destino && e.marcos[0] && URL.canParse(e.destino, e.marcos[0]) ? new URL(e.destino, e.marcos[0]).href : e.destino
  const parcial = completo && !URL.canParse(completo)
  const detalle = [
    `Página: ${enLinea(url, 2000)}`,
    `Elemento: ${ROLES[e.rol] ?? e.rol} ${enLinea(e.nombre) || 'sin nombre'}`,
    ...(e.marcos.length ? [`Está dentro de otra página incrustada, que dice ser: ${enLinea(e.marcos[0]!, 2000)}`] : []),
    ...(e.texto ? [`Contenido: ${enLinea(e.texto)}`] : []),
    ...(completo ? [`Lleva a: ${enLinea(completo, 2000)}${parcial ? ' (dirección parcial: la completa la página)' : ''}`] : []),
  ].join('\n')
  return { url, huella: e.huella, detalle }
}

const aTexto = (salida: unknown): string => {
  const contenido = (salida as { content?: unknown } | null)?.content ?? salida
  if (typeof contenido === 'string') return contenido
  return Array.isArray(contenido) ? contenido.map((b: { text?: unknown }) => (typeof b.text === 'string' ? b.text : '')).join('\n') : ''
}
const esError = (texto: string) => texto.startsWith('### Error')

// Las acciones van de una en una: dos llamadas a la vez comparten la misma página.
let turno: Promise<unknown> = Promise.resolve()
function enTurno<T>(accion: () => Promise<T>): Promise<T> {
  const resultado = turno.then(() => accion())
  turno = resultado.catch(() => {})
  return resultado
}

export async function navegador(permiso: 'leer' | 'todo'): Promise<StructuredToolInterface[]> {
  // Si una página lo dejó inservible se cerró, y aquí se abre otro.
  const abrir = async () => {
    try {
      return await (abierto ??= abrirNavegador())
    } catch (error) {
      await cerrarNavegador().catch(() => {})
      throw error
    }
  }
  await abrir()

  // El adaptador antepone a cada herramienta el nombre del servidor: web_browser_click.
  const llamar = async (nombre: string, datos: Record<string, unknown>): Promise<string> => {
    const todas = await abrir()
    try {
      return aTexto(await todas.find((t) => t.name === `web_${nombre}`)!.invoke(datos))
    } catch (error) {
      return `### Error\n${error instanceof Error ? error.message : error}`
    }
  }
  /** Cierra el navegador: una página puede negarse a que se abra otra encima. */
  const salir = () => cerrarNavegador().catch(() => {})

  /** La página actual, o un mensaje si no se puede entregar. Revisa la dirección cada vez, porque la página puede haber cambiado sola. */
  const leerPagina = async (): Promise<Pagina & { aviso: string } | string> => {
    let aviso = ''
    let texto = await llamar('browser_snapshot', {})
    for (let i = 0; i < 3 && esError(texto) && texto.includes('modal state'); i++) {
      aviso = 'La página mostró un aviso y se cerró sin aceptarlo.\n'
      await llamar('browser_handle_dialog', { accept: false })
      texto = await llamar('browser_snapshot', {})
    }
    if (esError(texto) && texto.includes('modal state')) {
      await salir()
      return 'La página abrió una ventana que aquí no se puede usar, como la de elegir un archivo. Se salió de ella.'
    }
    if (esError(texto) && /distribution .{0,40} is not found/.test(texto)) throw new Error('No encontré Google Chrome. Instálalo y vuelve a ejecutar el flujo.')
    if (esError(texto)) {
      await salir()
      return COLGADA
    }
    const pagina = leerCaptura(texto)
    if (pagina?.url === 'about:blank') return 'No hay ninguna página abierta.'
    if (!pagina || !(await direccionPermitida(pagina.url))) {
      await salir()
      return FUERA
    }
    return { ...pagina, aviso }
  }
  const entregar = async (error = '', siNoSeVe = ''): Promise<string> => {
    const p = await leerPagina()
    if (typeof p === 'string') return siNoSeVe + p
    const contenido = comoDatos(`${error && `La acción falló: ${error}\n`}Dirección: ${p.url}\nTítulo: ${p.titulo}\n${p.arbol}`)
    return `${p.aviso}${p.pestanas ? 'Hay otra pestaña abierta, que no se lee. Para verla, abre su dirección.\n' : ''}${contenido}`
  }
  const actuar = async (nombre: string, datos: Record<string, unknown>) => {
    const envia = nombre !== 'browser_navigate'
    const texto = await llamar(nombre, datos)
    if (esError(texto) && texto.includes('callTool: Timeout')) {
      await salir()
      return envia ? HECHA + COLGADA : COLGADA
    }
    // La página anterior pregunta si se puede salir de ella. Al abrir otra, la respuesta es sí.
    if (!envia && /### Modal state\n- \[?"beforeunload" dialog/.test(texto)) await llamar('browser_handle_dialog', { accept: true })
    return entregar(esError(texto) ? enLinea(texto.slice('### Error'.length), 1500) : '', envia ? HECHA : '')
  }

  const conAprobacion = async (llamada: string | undefined, titulo: string, ref: string, extra: string[], accion: () => Promise<string>): Promise<string> => {
    if (!llamada) throw new Error('Falta el identificador de la acción que se debe aprobar.')
    const buscar = async () => {
      const p = await leerPagina()
      return typeof p === 'string' ? p : buscarElemento(p, ref) ?? 'No se pudo identificar ese elemento en la página. No se hizo nada. Lee la página otra vez y usa una referencia que aparezca en ella.'
    }
    let mostrado = pendientes.get(llamada)
    if (!mostrado) {
      const hallado = await buscar()
      if (typeof hallado === 'string') return hallado
      mostrado = hallado
      pendientes.set(llamada, mostrado)
    }
    const aprobado = pedirAprobacion(titulo, [mostrado.detalle, ...extra].join('\n'))
    pendientes.delete(llamada)
    if (!aprobado) return RECHAZADO
    const actual = await buscar()
    if (typeof actual === 'string') return actual
    if (actual.url !== mostrado.url || actual.huella !== mostrado.huella) return 'La página cambió después de la aprobación. No se hizo nada. Lee la página otra vez.'
    return accion()
  }

  const ref = z.string().regex(/^(f\d+)?e\d+$/).describe('Referencia del elemento en la última lectura de la página, por ejemplo e12')
  const lectura = [
    tool(({ url }) => enTurno(async () => ((await direccionPermitida(url)) ? actuar('browser_navigate', { url }) : NO_PERMITIDA)), {
      name: 'browser_navigate', description: 'Abre una página web pública y devuelve su contenido.', schema: z.object({ url: z.string().describe('Dirección completa, con http o https') }),
    }),
    tool(() => enTurno(() => entregar()), { name: 'browser_snapshot', description: 'Lee la página abierta.', schema: z.object({}) }),
  ]
  const acciones = [
    tool(({ target }, config) => enTurno(() => conAprobacion(config.toolCall?.id, 'Pulsar en una página', target, [], () => actuar('browser_click', { target }))), {
      name: 'browser_click', description: 'Pulsa un elemento de la página abierta. Pide aprobación a la persona.', schema: z.object({ target: ref }),
    }),
    tool(({ target, text, submit }, config) => enTurno(() => conAprobacion(config.toolCall?.id, 'Escribir en una página', target,
      [`Texto que se escribe: ${enLinea(JSON.stringify(text), Infinity)}`, ...(submit ? ['Después se pulsa Intro, que puede enviar el formulario.'] : [])],
      () => actuar('browser_type', { target, text, submit: submit === true }))), {
      name: 'browser_type', description: 'Escribe en un campo de la página abierta y reemplaza lo que tenga. Pide aprobación a la persona.',
      schema: z.object({ target: ref, text: z.string(), submit: z.boolean().optional().describe('Pulsar Intro al terminar') }),
    }),
  ]
  return [...lectura, ...(permiso === 'todo' ? acciones : [])] as unknown as StructuredToolInterface[]
}
