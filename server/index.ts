import { existsSync } from 'node:fs'
import { mkdir, readFile, readdir, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import Anthropic from '@anthropic-ai/sdk'
import { Aviso, leerFlujo, nombreArchivo, renovarNombres, revisarFlujo, usaIA, type Flujo } from '../shared/flujo.ts'
import { crearProyecto, RAIZ } from './codigo.ts'
import { dibujar, elegirIA, programar, type IA } from './ia.ts'
import { borrarAvance, ejecutarProyecto, guardarDocumento, leerAvance, listarDocumentos, responder as responderEjecucion, type Programa, type Suceso } from './ejecutar.ts'
import { buscarCambios, carpetaDe, comprobar, escribirEntero, guardarProyecto, sinEnlaces } from './proyecto.ts'
import { carpetaUsable, elegirCarpeta } from './carpeta.ts'
import { leerAgente } from '../shared/agente.ts'

/** `instrucciones` permite que la IA adapte el código de un nodo. */
type Opciones = { ia?: IA; iaVisible?: string | null; datos?: string; dist?: string; instrucciones?: boolean; programa?: Programa; estaticos?: (p: IncomingMessage, r: ServerResponse) => void }

function eleccionDelFlujo(f: Flujo): { proveedor?: string; modelo?: string } {
  const nodos = f.nodos.filter(usaIA)
  if (!nodos.length) return {}
  const proveedor = String(nodos[0]!.config.proveedor)
  if (!nodos.every((n) => n.config.proveedor === proveedor)) return {}
  const clave = proveedor === 'cursor' ? 'modeloCursor' : proveedor === 'antigravity' ? 'modeloAgy' : proveedor === 'claude-code' ? 'modeloClaude' : 'modelo'
  const modelo = String(nodos[0]!.config[clave] ?? '')
  return nodos.every((n) => String(n.config[clave] ?? '') === modelo) ? { proveedor, modelo } : { proveedor }
}

function eleccionDelPedido(f: Flujo, cuerpo: Record<string, unknown>): { proveedor?: string; modelo?: string } {
  return f.nodos.some(usaIA) ? eleccionDelFlujo(f) : {
    proveedor: typeof cuerpo.proveedor === 'string' ? cuerpo.proveedor : undefined,
    modelo: typeof cuerpo.modelo === 'string' ? cuerpo.modelo : undefined,
  }
}

async function leerCuerpo(p: IncomingMessage, maximo = 2_000_000): Promise<Record<string, unknown>> {
  const partes: Buffer[] = []
  let total = 0
  for await (const parte of p) {
    total += (parte as Buffer).length
    // Se sigue leyendo sin guardar: cortar aquí cerraría la conexión antes de poder avisar.
    if (total <= maximo) partes.push(parte as Buffer)
  }
  if (total > maximo) throw new Aviso(maximo > 2_000_000 ? 'El documento ocupa más de 25 MB.' : 'El flujo es demasiado grande.')
  try {
    const dato: unknown = JSON.parse(Buffer.concat(partes).toString('utf8'))
    if (dato && typeof dato === 'object') return dato as Record<string, unknown>
  } catch { /* se avisa abajo */ }
  throw new Aviso('La petición no tiene el formato esperado.')
}

const siNoExiste = <T>(hacer: () => T) => (e: NodeJS.ErrnoException): T => {
  if (e.code === 'ENOENT') return hacer()
  throw e
}

async function leerGuardado(archivo: string): Promise<Flujo> {
  const t = await readFile(archivo, 'utf8').catch(siNoExiste(() => { throw new Aviso('Ese flujo ya no existe.') }))
  try {
    return renovarNombres(leerFlujo(JSON.parse(t)))
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof Aviso)) throw error
    throw new Aviso(`El archivo ${path.basename(archivo)} está dañado.${error instanceof Aviso ? ` ${error.message}` : ''}`)
  }
}

/** Dice si falta `dist/` o si el código del editor cambió después. Mira también las carpetas, que cambian al borrar un archivo. */
export async function hayQueConstruir(raiz: string): Promise<boolean> {
  const hecho = await stat(path.join(raiz, 'dist', 'index.html')).catch(() => null)
  if (!hecho) return true
  const rutas = ['vite.config.ts', 'package-lock.json']
  for (const d of ['web', 'shared']) rutas.push(d, ...(await readdir(path.join(raiz, d), { recursive: true })).map((r) => path.join(d, r)))
  const fechas = await Promise.all(rutas.map(async (r) => (await stat(path.join(raiz, r))).mtimeMs))
  return fechas.some((x) => x > hecho.mtimeMs)
}

const TIPOS_ARCHIVO: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }

/** La respuesta ya se envió. */
const RESPONDIDO = Symbol('respondido')

const TEXTO = { 'Content-Type': 'text/plain; charset=utf-8' }

function falloAlServir(error: NodeJS.ErrnoException, r: ServerResponse): void {
  // Una dirección con «%» suelto o con un carácter nulo es culpa de quien la pide.
  if (error instanceof URIError || error.code === 'ERR_INVALID_ARG_VALUE') return void r.writeHead(400).end()
  console.error(error)
  r.writeHead(500, TEXTO).end('Algo falló en FlowSketch. El detalle está en la terminal.')
}

/** La cancelación misma, o un envío que la persona cortó. Cualquier otro error, aunque llegue después, es real. */
const esCancelacion = (error: unknown, p: IncomingMessage, senal: AbortSignal) => error === p.errored ||
  (senal.aborted && (error === senal.reason || error instanceof Anthropic.APIUserAbortError || (error instanceof Error && error.name === 'AbortError')))

async function servirDist(base: string, p: IncomingMessage, r: ServerResponse): Promise<void> {
  const ruta = path.join(base, decodeURIComponent(new URL(p.url ?? '/', 'http://x').pathname))
  const archivo = ruta.startsWith(base + path.sep) && path.extname(ruta) ? ruta : path.join(base, 'index.html')
  const datos = await readFile(archivo).catch(siNoExiste(() => null))
  if (!datos) return void r.writeHead(404, TEXTO).end(path.basename(archivo) === 'index.html' ? 'Falta el editor. Cierra FlowSketch y ejecuta «npm start».' : 'No existe.')
  r.setHeader('Content-Type', TIPOS_ARCHIVO[path.extname(archivo)] ?? 'application/octet-stream')
  r.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'")
  r.end(datos)
}

export function crearServidor({ ia, iaVisible, datos = RAIZ, dist = path.join(RAIZ, 'dist'), instrucciones = true, programa, estaticos = (p, r) => void servirDist(dist, p, r).catch((e) => falloAlServir(e, r)) }: Opciones = {}) {
  const flujos = path.resolve(datos, 'flujos')
  const proyectos = path.resolve(datos, 'proyectos')
  const conIA = (eleccion: { proveedor?: string; modelo?: string } = {}): IA => {
    if (ia) return ia
    const elegida = elegirIA(eleccion)
    if (!elegida) throw new Aviso('No hay ninguna IA conectada. Instala Cursor o Antigravity, define ANTHROPIC_API_KEY o instala Claude Code, y reinicia FlowSketch.')
    return elegida
  }

  async function api(p: IncomingMessage, r: ServerResponse, ruta: string, senal: AbortSignal): Promise<unknown> {
    if (p.method === 'GET' && ruta === '/api/estado') return { ia: ia?.nombre ?? iaVisible ?? null }
    if (p.method === 'GET' && ruta === '/api/flujos') {
      const archivos = (await readdir(flujos).catch(siNoExiste((): string[] => []))).filter((a) => /^[a-z0-9-]+\.json$/.test(a))
      return Promise.all(archivos.map(async (a) => ({ archivo: a.slice(0, -5), nombre: await leerGuardado(path.join(flujos, a)).then((f) => f.nombre).catch((error: unknown) => {
        console.error(`No se pudo leer ${a}: ${error}`)
        return a.slice(0, -5)
      }) })))
    }
    const uno = ruta.match(/^\/api\/flujos\/([a-z0-9-]+)$/)
    if (p.method === 'GET' && uno) return leerGuardado(path.join(flujos, `${uno[1]}.json`))
    const resultado = ruta.match(/^\/api\/resultados\/([a-z0-9-]+)\/(r-[a-z0-9-]+\.[a-z0-9]{1,5})$/)
    if (p.method === 'GET' && resultado) {
      const [, proyecto, nombre] = resultado as unknown as [string, string, string]
      const base = path.join(proyectos, proyecto)
      await sinEnlaces(base, `resultados/${nombre}`)
      const datos = await readFile(path.join(base, 'resultados', nombre)).catch(siNoExiste(() => null))
      if (!datos) return undefined
      // Siempre se descarga: un resultado con HTML no debe abrirse como si fuera parte de FlowSketch.
      r.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${nombre.slice(2)}"`, 'Cache-Control': 'no-store' }).end(datos)
      return RESPONDIDO
    }
    const resultadoEn = ruta.match(/^\/api\/resultados-en$/)
    if (p.method === 'GET' && resultadoEn) {
      const url = new URL(p.url ?? '', 'http://127.0.0.1')
      const carpeta = await carpetaUsable(url.searchParams.get('carpeta'))
      const nombre = url.searchParams.get('archivo') ?? ''
      if (!/^r-[a-z0-9-]+\.[a-z0-9]{1,5}$/.test(nombre)) return undefined
      await sinEnlaces(carpeta, `resultados/${nombre}`)
      const datos = await readFile(path.join(carpeta, 'resultados', nombre)).catch(siNoExiste(() => null))
      if (!datos) return undefined
      r.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${nombre.slice(2)}"`, 'Cache-Control': 'no-store' }).end(datos)
      return RESPONDIDO
    }
    if (p.method !== 'POST') return undefined
    const cuerpo = await leerCuerpo(p, ruta === '/api/documentos' ? Number.POSITIVE_INFINITY : undefined)
    if (ruta === '/api/carpeta') {
      const elegida = typeof cuerpo.ruta === 'string' && cuerpo.ruta.trim() ? await carpetaUsable(cuerpo.ruta, { crear: cuerpo.crear === true }) : await elegirCarpeta(typeof cuerpo.titulo === 'string' ? cuerpo.titulo.slice(0, 80) : 'Elige una carpeta')
      return { carpeta: elegida }
    }
    if (ruta === '/api/abrir-carpeta') {
      const elegida = cuerpo.carpeta ?? (await elegirCarpeta('Abre la carpeta del flujo'))
      if (!elegida) return { carpeta: null }
      const carpeta = await carpetaUsable(elegida)
      const archivo = path.join(carpeta, 'flujo.json')
      const flujo = renovarNombres(leerFlujo(JSON.parse(await readFile(archivo, 'utf8').catch(() => { throw new Aviso('En esa carpeta no hay un flujo de FlowSketch.') }))))
      return { ...flujo, carpeta }
    }
    if (ruta === '/api/agente') {
      const elegida = cuerpo.carpeta ?? (await elegirCarpeta('Elige la carpeta del agente'))
      if (!elegida) return { carpeta: null }
      const carpeta = await carpetaUsable(elegida)
      return { carpeta, texto: await leerAgente(carpeta) }
    }
    if (ruta === '/api/responder') {
      responderEjecucion(cuerpo.ejecucion, cuerpo.id, cuerpo.aprobado)
      return {}
    }
    const flujo = leerFlujo(cuerpo.flujo)

    if (ruta === '/api/flujos') {
      const nombre = nombreArchivo(flujo.nombre)
      if (!nombre) throw new Aviso('Ponle un nombre al flujo.')
      if (flujo.carpeta) {
        const carpeta = await carpetaUsable(flujo.carpeta, { crear: true })
        await escribirEntero(path.join(carpeta, 'flujo.json'), `${JSON.stringify({ ...flujo, carpeta }, null, 2)}\n`)
        return { archivo: nombre, carpeta }
      }
      const destino = path.join(flujos, `${nombre}.json`)
      if (existsSync(destino) && (await leerGuardado(destino)).id !== flujo.id) throw new Aviso('Otro flujo guardado ya usa ese nombre. Cambia el nombre de este.')
      await mkdir(flujos, { recursive: true })
      await escribirEntero(destino, `${JSON.stringify(flujo, null, 2)}\n`)
      return { archivo: nombre }
    }
    if (ruta === '/api/documentos') return cuerpo.nombre === undefined ? listarDocumentos(flujo, proyectos) : guardarDocumento(flujo, proyectos, { carpeta: cuerpo.carpeta, nombre: cuerpo.nombre, datos: cuerpo.datos })
    if (ruta === '/api/avance') return leerAvance(flujo, proyectos)
    if (ruta === '/api/avance-borrar') { await borrarAvance(flujo, proyectos); return {} }
    if (ruta === '/api/ejecutar') {
      const { entrada } = cuerpo
      if (cuerpo.continuar !== true && (typeof entrada !== 'string' || !entrada.trim())) throw new Aviso('Escribe algo para empezar.')
      // Una línea de JSON por suceso. Hasta el primero, un fallo se responde como en el resto de la API.
      const emitir = (s: Suceso) => {
        if (r.destroyed) return
        if (!r.headersSent) r.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' })
        r.write(`${JSON.stringify(s)}\n`)
      }
      try {
        await ejecutarProyecto(flujo, proyectos, { entrada: typeof entrada === 'string' ? entrada.slice(0, 200_000) : '', reconectar: cuerpo.reconectar === true, continuar: cuerpo.continuar === true }, emitir, senal, programa)
      } catch (error) {
        if (!r.headersSent || senal.aborted) throw error
        if (!(error instanceof Aviso)) console.error(error)
        emitir({ tipo: 'error', mensaje: error instanceof Aviso ? error.message : 'Algo falló en FlowSketch. El detalle está en la terminal.' })
      }
      r.end()
      return RESPONDIDO
    }
    if (ruta === '/api/dibujar') {
      if (typeof cuerpo.peticion !== 'string' || !cuerpo.peticion.trim()) throw new Aviso('Escribe qué quieres que haga el flujo.')
      return dibujar(conIA(eleccionDelPedido(flujo, cuerpo)), flujo, cuerpo.peticion.slice(0, 10_000), senal)
    }
    if (ruta === '/api/codigo') {
      const problemas = revisarFlujo(flujo)
      if (problemas.length) throw new Aviso(problemas[0]!.mensaje)
      const conNotas = flujo.nodos.find((n) => n.notas.trim())
      if (conNotas && !instrucciones) throw new Aviso(`«${conNotas.nombre}» tiene «Instrucciones para la IA», que todavía no están disponibles. Bórralas para crear el código.`)
      // Al continuar una ejecución a medias se reutiliza el código ya creado: volver a pedir las instrucciones podría cambiarlo y borrar el avance.
      if (cuerpo.reusar === true) {
        try {
          const carpeta = await carpetaDe(flujo, proyectos)
          return { carpeta, resumen: '', codigo: await readFile(path.join(carpeta, 'src', 'grafo.ts'), 'utf8') }
        } catch { /* Si aún no hay proyecto, se crea como siempre. */ }
      }
      let resumen = ''
      let archivos = crearProyecto(flujo)
      // Antes de comprobar y de llamar a la IA: ese trabajo se perdería si la persona prefiere dejar su código como está.
      if (cuerpo.confirmar !== true) {
        const { cambiados } = await buscarCambios(flujo, archivos, proyectos)
        if (cambiados.length) return { cambiados }
      }
      if (conNotas) {
        const r = await programar(conIA(eleccionDelPedido(flujo, cuerpo)), flujo, (propias) => comprobar(crearProyecto(flujo, propias)), senal)
        archivos = crearProyecto(flujo, r.propias)
        resumen = r.resumen
      } else {
        const errores = await comprobar(archivos)
        if (errores) throw new Error(`El código creado tiene errores:\n${errores}`)
      }
      if (flujo.carpeta) await escribirEntero(path.join(await carpetaUsable(flujo.carpeta, { crear: true }), 'flujo.json'), `${JSON.stringify(flujo, null, 2)}\n`)
      return { ...(await guardarProyecto(flujo, archivos, cuerpo.confirmar === true, proyectos, senal)), resumen, codigo: archivos['src/grafo.ts'] }
    }
    return undefined
  }

  return createServer(async (p, r) => {
    r.setHeader('X-Content-Type-Options', 'nosniff')
    // Solo este equipo y solo esta página: otra web abierta en el navegador no puede usar la API.
    const host = p.headers.host ?? ''
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return void r.writeHead(403).end()
    // `new URL` falla con direcciones como «//», y un error sin capturar aquí detendría el servidor.
    if (!URL.canParse(p.url ?? '/', 'http://x')) return void r.writeHead(400).end()
    const ruta = new URL(p.url ?? '/', 'http://x').pathname
    if (!ruta.startsWith('/api/')) return estaticos(p, r)
    const responder = (codigo: number, dato: unknown) => {
      if (!r.destroyed) r.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(JSON.stringify(dato))
    }
    const { origin, 'content-type': tipo, 'sec-fetch-site': sitio = 'none' } = p.headers
    const deOtraWeb = (origin !== undefined && origin !== `http://${host}`) || !['none', 'same-origin'].includes(String(sitio))
    if (deOtraWeb || (p.method !== 'GET' && (!origin || !tipo?.startsWith('application/json')))) return responder(403, { error: 'Petición no permitida.' })
    const corte = new AbortController()
    r.on('close', () => { if (!r.writableFinished) corte.abort() })
    try {
      const dato = await api(p, r, ruta, corte.signal)
      if (dato === RESPONDIDO) return
      responder(dato === undefined ? 404 : 200, dato ?? { error: 'No existe.' })
    } catch (error) {
      if (esCancelacion(error, p, corte.signal)) return
      if (error instanceof Aviso && !corte.signal.aborted) return responder(400, { error: error.message })
      console.error(error)
      responder(500, { error: 'Algo falló en FlowSketch. El detalle está en la terminal.' })
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let estaticos: Opciones['estaticos']
  if (process.argv.includes('--dev')) {
    const { createServer: crearVite } = await import('vite')
    const vite = await crearVite({ server: { middlewareMode: true, ws: { host: '127.0.0.1' } }, appType: 'spa' })
    estaticos = (p, r) => vite.middlewares(p, r)
  } else if (await hayQueConstruir(RAIZ)) {
    console.log('Preparando el editor…')
    const { build } = await import('vite')
    await build({ root: path.join(RAIZ, 'web'), configFile: path.join(RAIZ, 'vite.config.ts'), logLevel: 'warn' })
  }
  const puerto = Number(process.env.PORT ?? 5180)
  // Sin `ia` fija: Crear y Dibujar usan el modelo elegido en el flujo.
  const visible = elegirIA()
  const servidor = crearServidor({ iaVisible: visible?.nombre ?? null, estaticos })
  servidor.on('error', (e: NodeJS.ErrnoException) => {
    console.error(e.code === 'EADDRINUSE' ? `El puerto ${puerto} está ocupado. Usa otro con la variable PORT.` : e)
    process.exit(1)
  })
  servidor.listen(puerto, '127.0.0.1', () => console.log(`FlowSketch está en http://localhost:${puerto}\nIA: ${visible?.nombre ?? 'sin conectar'}`))
}
