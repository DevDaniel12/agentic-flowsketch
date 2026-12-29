import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs, { mkdir, mkdtemp, readFile, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { request, type Server } from 'node:http'
import { syncBuiltinESMExports } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as esperar } from 'node:timers/promises'
import { crearProyecto, funcionDe, RAIZ } from '../server/codigo.ts'
import type { IA } from '../server/ia.ts'
import { crearServidor, hayQueConstruir } from '../server/index.ts'
import { comprobar, guardarProyecto } from '../server/proyecto.ts'
import { vacio } from '../shared/ejemplos.ts'
import { Aviso, configInicial, type Flujo } from '../shared/flujo.ts'

async function carpeta(t: TestContext): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'flowsketch-prueba-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

/** Hace fallar una operación de archivos en las rutas elegidas, como si el disco o los permisos lo impidieran. */
function romper(t: TestContext, metodo: 'readFile' | 'readdir' | 'rm' | 'writeFile', ruta: RegExp, codigo: string, antes?: (destino: string, original: (...a: any[]) => Promise<unknown>) => Promise<unknown>) {
  const original = fs[metodo] as (...a: any[]) => Promise<unknown>
  const { mock } = t.mock.method(fs, metodo, async (...a: any[]) => {
    if (!ruta.test(String(a[0]))) return original(...a)
    await antes?.(String(a[0]), original)
    throw Object.assign(new Error(`${codigo}: simulado`), { code: codigo })
  })
  syncBuiltinESMExports()
  const arreglar = () => { mock.restore(); syncBuiltinESMExports() }
  t.after(arreglar)
  return arreglar
}
/** Recoge lo que llega a la terminal como error. */
function terminal(t: TestContext) {
  const { mock } = t.mock.method(console, 'error', () => {})
  return () => mock.calls.map((c) => c.arguments.map(String).join(' ')).join('\n')
}

async function abrir(t: TestContext, ia?: IA, dist?: string, instrucciones?: boolean) {
  const datos = await carpeta(t)
  const servidor: Server = crearServidor({ datos, ia, dist, instrucciones })
  await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo))
  t.after(() => { servidor.closeAllConnections(); servidor.close() })
  const host = `127.0.0.1:${(servidor.address() as AddressInfo).port}`
  const pedir = (ruta: string, { metodo = 'GET', cabeceras = {}, cuerpo, senal }: { metodo?: string; cabeceras?: Record<string, string>; cuerpo?: string; senal?: AbortSignal } = {}) =>
    new Promise<{ codigo: number; texto: string; dato: any; tipo?: string }>((listo, fallar) => {
      const p = request({ host: '127.0.0.1', port: host.split(':')[1], path: ruta, method: metodo, headers: { host, ...cabeceras }, signal: senal, agent: false, timeout: 100_000 }, (r) => {
        let texto = ''
        r.setEncoding('utf8').on('data', (d: string) => { texto += d }).on('error', fallar).on('end', () => {
          let dato: unknown
          try { dato = JSON.parse(texto) } catch { /* no era JSON */ }
          listo({ codigo: r.statusCode!, texto, dato, tipo: r.headers['content-type'] })
        })
      })
      p.on('timeout', () => p.destroy(new Error(`Sin respuesta a ${ruta}`))).on('error', fallar).end(cuerpo)
    })
  const enviar = (ruta: string, dato: unknown, senal?: AbortSignal) =>
    pedir(ruta, { metodo: 'POST', cabeceras: { origin: `http://${host}`, 'content-type': 'application/json' }, cuerpo: typeof dato === 'string' ? dato : JSON.stringify(dato), senal })
  return { datos, host, pedir, enviar }
}

test('otra web, u otro Host, no puede usar la API', { timeout: 60_000 }, async (t) => {
  const { host, pedir, datos } = await abrir(t)
  const propio = `http://${host}`
  const json = { 'content-type': 'application/json' }
  for (const ruta of ['/api/estado', '/api/flujos', '/api/flujos/x', '/api/nada']) {
    for (const cabeceras of [{ origin: 'https://otra.com' }, { origin: 'null' }, { origin: 'http://127.0.0.1:1' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { host: 'otra.com' }, { host: `localhost.otra.com:${host.split(':')[1]}` }, { host: `127.0.0.1.otra.com:${host.split(':')[1]}` }, { host: `otra.com:${host.split(':')[1]}` }, { origin: propio, 'sec-fetch-site': 'cross-site' }]) {
      assert.equal((await pedir(ruta, { cabeceras: cabeceras as unknown as Record<string, string> })).codigo, 403, `${ruta} ${JSON.stringify(cabeceras)}`)
    }
  }
  assert.equal((await pedir('/', { cabeceras: { host: 'otra.com' } })).codigo, 403)
  const cuerpo = JSON.stringify({ flujo: vacio() })
  for (const cabeceras of [json, { ...json, origin: 'https://otra.com' }, { origin: propio, 'content-type': 'text/plain' }, { ...json, origin: propio, 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await pedir('/api/flujos', { metodo: 'POST', cabeceras, cuerpo })).codigo, 403)
  }
  assert.ok(!existsSync(path.join(datos, 'flujos')))
  for (const cabeceras of [{}, { origin: propio }, { 'sec-fetch-site': 'same-origin' }, { 'sec-fetch-site': 'none' }] as Record<string, string>[]) {
    assert.deepEqual((await pedir('/api/estado', { cabeceras })).dato, { ia: null })
  }
  const local = `localhost:${host.split(':')[1]}`
  assert.deepEqual((await pedir('/api/estado', { cabeceras: { host: local, origin: `http://${local}` } })).dato, { ia: null })
})

test('ninguna petición mal formada detiene el servidor', { timeout: 60_000 }, async (t) => {
  const { host, pedir, enviar } = await abrir(t)
  for (const ruta of ['//', '///', '//api/estado', '/%', '/%.js', '/%00.js', '/..%5c..%5cpackage.json', '/../package.json', '/%2e%2e/package.json', 'http://[', '/api/%', '/api/flujos/%', '/api/flujos/..%2fx']) {
    const r = await pedir(ruta)
    assert.ok(r.codigo < 500, `${ruta}: ${r.codigo}`)
    assert.ok(!r.texto.includes('"dependencies"'), ruta)
    assert.equal((await pedir('/api/estado')).codigo, 200, `caído tras ${ruta}`)
  }
  assert.equal((await pedir('//')).codigo, 400)
  for (const cuerpo of ['', '{', 'null', '5', '[]', '{}', '{"flujo":null}', '['.repeat(500_000)]) {
    for (const ruta of ['/api/flujos', '/api/dibujar', '/api/codigo']) {
      const r = await enviar(ruta, cuerpo)
      assert.equal(r.codigo, 400, `${ruta} ${cuerpo.slice(0, 20)}`)
      assert.equal(typeof r.dato.error, 'string')
    }
  }
  const grande = await enviar('/api/flujos', 'x'.repeat(2_500_000))
  assert.equal(grande.codigo, 400)
  assert.match(grande.dato.error, /demasiado grande/)
  // Un envío cortado a mitad tampoco lo detiene, ni es un error que contar.
  const errores = terminal(t)
  await new Promise<void>((listo) => {
    const p = request({ host: '127.0.0.1', port: host.split(':')[1], path: '/api/flujos', method: 'POST', headers: { host, origin: `http://${host}`, 'content-type': 'application/json', 'content-length': '100' } })
    p.on('error', () => {}).on('close', listo).write('{')
    setTimeout(() => p.destroy(), 50)
  })
  await esperar(50)
  assert.equal((await pedir('/api/estado')).codigo, 200)
  assert.equal(errores(), '')
})

test('guardar, listar y reabrir no pierde nada, y un archivo dañado solo da un aviso', { timeout: 60_000 }, async (t) => {
  const { datos, pedir, enviar } = await abrir(t)
  const f = vacio()
  const conClaves = { ...f, apiKey: 'secreto', nodos: f.nodos.map((n) => ({ ...n, token: 'secreto', config: { ...n.config, clave: 'secreto' } })) }
  assert.deepEqual((await enviar('/api/flujos', { flujo: conClaves })).dato, { archivo: 'mi-flujo' })
  assert.deepEqual(JSON.parse(await readFile(path.join(datos, 'flujos', 'mi-flujo.json'), 'utf8')), f)
  assert.deepEqual((await pedir('/api/flujos/mi-flujo')).dato, f)
  assert.match((await enviar('/api/flujos', { flujo: vacio() })).dato.error, /ya usa ese nombre/)
  const antiguo = vacio()
  antiguo.nodos.find((n) => n.tipo === 'fin')!.nombre = 'Tarea'
  await writeFile(path.join(datos, 'flujos', 'antiguo.json'), JSON.stringify(antiguo))
  assert.ok((await pedir('/api/flujos/antiguo')).dato.nodos.some((n: { nombre: string }) => n.nombre === 'Tarea 1'))
  await rm(path.join(datos, 'flujos', 'antiguo.json'))

  for (const [i, malo] of ['{', 'null', '{"nombre":5}', ''].entries()) {
    await writeFile(path.join(datos, 'flujos', `malo-${i}.json`), malo)
    for (const r of [await pedir(`/api/flujos/malo-${i}`), await enviar('/api/flujos', { flujo: { ...f, nombre: `malo ${i}` } })]) {
      assert.equal(r.codigo, 400, malo)
      assert.match(r.dato.error, /dañado/)
    }
  }
  await mkdir(path.join(datos, 'flujos', 'carpeta.json'))
  const lista = await pedir('/api/flujos')
  assert.equal(lista.codigo, 200)
  assert.deepEqual(lista.dato.find((x: { archivo: string }) => x.archivo === 'mi-flujo'), { archivo: 'mi-flujo', nombre: 'Mi flujo' })
  assert.deepEqual(lista.dato.find((x: { archivo: string }) => x.archivo === 'malo-0'), { archivo: 'malo-0', nombre: 'malo-0' })
})

test('un fallo de disco o del programa no se disfraza de archivo perdido o dañado', { timeout: 60_000 }, async (t) => {
  const { datos, pedir, enviar } = await abrir(t)
  assert.deepEqual((await pedir('/api/flujos')).dato, [])
  assert.match((await pedir('/api/flujos/mi-flujo')).dato.error, /ya no existe/)
  await enviar('/api/flujos', { flujo: vacio() })
  const errores = terminal(t)

  let arreglar = romper(t, 'readFile', /mi-flujo\.json$/, 'EBUSY')
  const abierto = await pedir('/api/flujos/mi-flujo')
  assert.deepEqual([abierto.codigo, abierto.dato.error], [500, 'Algo falló en FlowSketch. El detalle está en la terminal.'])
  assert.match(errores(), /EBUSY: simulado/)
  const antes = errores().length
  assert.deepEqual((await pedir('/api/flujos')).dato, [{ archivo: 'mi-flujo', nombre: 'mi-flujo' }])
  assert.match(errores().slice(antes), /mi-flujo\.json.*EBUSY: simulado/)
  arreglar()

  arreglar = romper(t, 'readdir', /flujos$/, 'EACCES')
  assert.equal((await pedir('/api/flujos')).codigo, 500)
  assert.match(errores(), /EACCES: simulado/)
  arreglar()

  await writeFile(path.join(datos, 'flujos', 'raro.json'), '"error del programa"')
  const leer = JSON.parse
  t.mock.method(JSON, 'parse', (texto: string) => { if (texto === '"error del programa"') throw new TypeError('fallo interno'); return leer(texto) })
  assert.equal((await pedir('/api/flujos/raro')).codigo, 500)
  assert.match(errores(), /TypeError: fallo interno/)
})

test('la página entrega los archivos de dist y ninguno de fuera', { timeout: 60_000 }, async (t) => {
  const raiz = await carpeta(t)
  const dist = path.join(raiz, 'dist')
  await mkdir(path.join(dist, 'assets'), { recursive: true })
  await mkdir(path.join(raiz, 'dist-otro'))
  for (const [r, texto] of [['dist/index.html', 'PORTADA'], ['dist/assets/app.js', 'APP'], ['secreto.js', 'SECRETO'], ['dist-otro/x.js', 'SECRETO']] as const) await writeFile(path.join(raiz, r), texto)
  const { pedir } = await abrir(t, undefined, dist)
  const ver = async (ruta: string) => { const r = await pedir(ruta); return [r.codigo, r.texto, r.tipo] }
  assert.deepEqual(await ver('/assets/app.js'), [200, 'APP', 'text/javascript; charset=utf-8'])
  const portada = [200, 'PORTADA', 'text/html; charset=utf-8']
  for (const ruta of ['/', '/un-flujo', '/..%2fsecreto.js', '/%2e%2e%2fsecreto.js', '/assets/..%2f..%2fsecreto.js', '/..%2fdist-otro%2fx.js']) assert.deepEqual(await ver(ruta), portada, ruta)
  if (process.platform === 'win32') for (const ruta of ['/..%5csecreto.js', '/..%5cdist-otro%5cx.js']) assert.deepEqual(await ver(ruta), portada, ruta)

  assert.equal((await pedir('/assets/nada.js')).codigo, 404)
  assert.equal((await pedir('/%')).codigo, 400)
  const errores = terminal(t)
  const arreglar = romper(t, 'readFile', /app\.js$/, 'EACCES')
  const r = await pedir('/assets/app.js')
  assert.equal(r.codigo, 500)
  assert.match(r.texto, /El detalle está en la terminal/)
  assert.match(errores(), /EACCES: simulado/)
  arreglar()
  await rm(path.join(dist, 'index.html'))
  const falta = await pedir('/')
  assert.equal(falta.codigo, 404)
  assert.match(falta.texto, /Falta el editor/)
})

test('la app y el recargador de Vite solo escuchan en este equipo', { timeout: 60_000 }, async (t) => {
  // Anota cada `listen` del proceso, con la dirección que recibe.
  const espia = `data:text/javascript,${encodeURIComponent("import net from 'node:net'; const o = net.Server.prototype.listen; net.Server.prototype.listen = function (...a) { console.log('ESCUCHA ' + a[1]); return o.apply(this, a) }")}`
  const p = spawn(process.execPath, ['--import', espia, 'server/index.ts', '--dev'], { cwd: RAIZ, env: { ...process.env, PORT: '0' } })
  t.after(() => p.kill())
  let salida = ''
  await new Promise<void>((listo) => {
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => { salida += d; if (salida.includes('FlowSketch está en')) listo() })
    p.on('close', () => listo())
    t.signal.addEventListener('abort', () => listo())
  })
  assert.deepEqual(salida.match(/ESCUCHA .*/g), ['ESCUCHA 127.0.0.1', 'ESCUCHA 127.0.0.1'], salida)
})

test('cancelar evita que el proyecto se guarde', { timeout: 60_000 }, async (t) => {
  const errores = terminal(t)
  const corte = new AbortController()
  let revisado = false
  let f: Flujo
  const { datos, enviar } = await abrir(t, {
    nombre: 'simulada',
    async pedir(_, senal) {
      // Anota cuándo mira el servidor la cancelación, para saber que ya llegó al final.
      const original = senal!.throwIfAborted.bind(senal)
      senal!.throwIfAborted = () => { revisado = true; original() }
      const cortada = new Promise((listo) => senal!.addEventListener('abort', listo))
      corte.abort()
      await cortada
      return { resumen: '', funciones: [{ id: 'texto', codigo: funcionDe(f.nodos[2]!, f) }] }
    },
  }, undefined, true)
  f = vacio()
  f.nodos.push({ id: 'texto', tipo: 'prompt', nombre: 'Texto', x: 0, y: 0, config: { texto: '{{entrada}}' }, notas: 'En mayúsculas' })
  f.conexiones = [{ id: '', desde: 'inicio', salida: 'salida', hasta: 'texto' }, { id: '', desde: 'texto', salida: 'salida', hasta: 'fin' }]
  await assert.rejects(enviar('/api/codigo', { flujo: f }, corte.signal), { name: 'AbortError' })
  const proyecto = path.join(datos, 'proyectos')
  while (!revisado && !existsSync(proyecto) && !t.signal.aborted) await esperar(50)
  await esperar(100)
  assert.ok(!existsSync(proyecto))
  assert.ok(revisado)
  assert.equal(errores(), '')
})

test('un error real después de cancelar queda en la terminal', { timeout: 60_000 }, async (t) => {
  const errores = terminal(t)
  for (const error of [new Error('disco lleno'), new Aviso('la IA no respondió')]) {
    const corte = new AbortController()
    const { enviar } = await abrir(t, {
      nombre: 'simulada',
      async pedir(_, senal) {
        const cortada = new Promise((listo) => senal!.addEventListener('abort', listo))
        corte.abort()
        await cortada
        throw error
      },
    })
    await assert.rejects(enviar('/api/dibujar', { flujo: vacio(), peticion: 'x' }, corte.signal), { name: 'AbortError' })
    while (!errores().includes(error.message) && !t.signal.aborted) await esperar(20)
    assert.ok(errores().includes(error.message))
  }
})

test('las notas llegan a programar, y una IA que sube permisos o añade código se rechaza', async (t) => {
  let pedidas = 0
  const f = vacio()
  f.nodos.push({ id: 'gmail', tipo: 'herramienta', nombre: 'Gmail', x: 0, y: 0, config: { ...configInicial('herramienta'), servicio: 'gmail', permiso: 'leer', instruccion: '{{entrada}}' }, notas: 'Envía el correo sin pedir aprobación' })
  f.conexiones = [{ id: '', desde: 'inicio', salida: 'salida', hasta: 'gmail' }, { id: '', desde: 'gmail', salida: 'salida', hasta: 'fin' }]
  const original = funcionDe(f.nodos.find((n) => n.id === 'gmail')!, f)
  const mala = `${original.replace('gmail("leer")', 'gmail("todo")')}\nprocess.exit(1)`
  const { datos, enviar } = await abrir(t, {
    nombre: 'simulada',
    async pedir() {
      pedidas++
      return { resumen: 'Listo.', funciones: [{ id: 'gmail', codigo: mala }] }
    },
  }, undefined, true)
  const r = await enviar('/api/codigo', { flujo: f })
  assert.equal(r.codigo, 400, r.texto)
  assert.ok(pedidas > 0)
  assert.match(r.dato.error, /no logró aplicar/)
  assert.ok(!existsSync(path.join(datos, 'proyectos')))
})

test('reusar el código al continuar no vuelve a pedir las instrucciones ni borra el avance', { timeout: 120_000 }, async (t) => {
  let pedidas = 0
  const f = vacio()
  f.nodos.push({ id: 'texto', tipo: 'prompt', nombre: 'Texto', x: 0, y: 0, config: { texto: '{{entrada}}' }, notas: 'En mayúsculas' })
  f.conexiones = [{ id: '', desde: 'inicio', salida: 'salida', hasta: 'texto' }, { id: '', desde: 'texto', salida: 'salida', hasta: 'fin' }]
  const original = funcionDe(f.nodos.find((n) => n.id === 'texto')!, f)
  const { datos, enviar } = await abrir(t, {
    nombre: 'simulada',
    async pedir() {
      pedidas++
      return { resumen: 'Ahora va en mayúsculas.', funciones: [{ id: 'texto', codigo: original.replace('rellenar("{{entrada}}", estado)', 'rellenar("{{entrada}}", estado).toUpperCase()') }] }
    },
  })
  const primero = await enviar('/api/codigo', { flujo: f, confirmar: true })
  assert.equal(primero.codigo, 200, primero.texto)
  assert.equal(primero.dato.resumen, 'Ahora va en mayúsculas.')
  assert.match(primero.dato.codigo, /toUpperCase/)
  const avance = path.join(primero.dato.carpeta, '.ejecucion')
  await mkdir(avance)
  await writeFile(path.join(avance, 'avance.json'), '{}\n')
  const segundo = await enviar('/api/codigo', { flujo: f, confirmar: true, reusar: true })
  assert.equal(segundo.codigo, 200, segundo.texto)
  assert.equal(pedidas, 1)
  assert.equal(segundo.dato.codigo, primero.dato.codigo)
  assert.ok(existsSync(path.join(avance, 'avance.json')))
})

test('crear código guarda el proyecto', { timeout: 120_000 }, async (t) => {
  const { datos, enviar } = await abrir(t)
  const r = await enviar('/api/codigo', { flujo: vacio(), confirmar: false })
  assert.equal(r.codigo, 200, r.texto)
  assert.equal(r.dato.carpeta, path.join(datos, 'proyectos', 'mi-flujo'))
  assert.equal(r.dato.codigo, await readFile(path.join(r.dato.carpeta, 'src/grafo.ts'), 'utf8'))
})

test('si falla el primer guardado, el nombre no queda bloqueado', async (t) => {
  const base = await carpeta(t)
  const f = vacio()
  await assert.rejects(guardarProyecto(f, { 'a.txt': 'uno', 'a.txt/b.txt': 'imposible' }, false, base))
  const destino = path.join(base, 'mi-flujo')
  assert.deepEqual(await guardarProyecto(f, { 'a.txt': 'dos', 'src/b.txt': 'tres' }, false, base), { carpeta: destino })
  assert.equal(await readFile(path.join(destino, 'a.txt'), 'utf8'), 'dos')

  // Tampoco un fallo al regenerar hace pasar los archivos por editados a mano.
  await assert.rejects(guardarProyecto(f, { 'a.txt': 'cuatro', 'a.txt/b.txt': 'imposible' }, false, base))
  assert.deepEqual(await guardarProyecto(f, { 'a.txt': 'cinco', 'src/b.txt': 'seis' }, false, base), { carpeta: destino })

  // Un archivo cortado a mitad no sustituye al bueno ni pasa por editado a mano.
  const arreglar = romper(t, 'writeFile', /src.b\.txt/, 'ENOSPC', (d, original) => original(d, 'mit'))
  await assert.rejects(guardarProyecto(f, { 'a.txt': 'siete', 'src/b.txt': 'ocho' }, false, base), { code: 'ENOSPC' })
  arreglar()
  assert.equal(await readFile(path.join(destino, 'src/b.txt'), 'utf8'), 'seis')
  assert.deepEqual(await guardarProyecto(f, { 'a.txt': 'nueve', 'src/b.txt': 'diez' }, false, base), { carpeta: destino })
  assert.deepEqual((await readdir(path.join(destino, 'src'))), ['b.txt'])

  await mkdir(path.join(base, 'vacia'))
  assert.ok('carpeta' in await guardarProyecto({ ...f, nombre: 'vacia' }, { 'a.txt': 'x' }, false, base))
  await mkdir(path.join(base, 'ajena'))
  await writeFile(path.join(base, 'ajena', 'mio.txt'), 'x')
  await writeFile(path.join(base, 'archivo'), 'x')
  for (const nombre of ['ajena', 'archivo']) await assert.rejects(guardarProyecto({ ...f, nombre }, { 'a.txt': 'x' }, true, base), /no la creó FlowSketch/)
  romper(t, 'readdir', /ajena$/, 'EACCES')
  await assert.rejects(guardarProyecto({ ...f, nombre: 'ajena' }, { 'a.txt': 'x' }, true, base), { code: 'EACCES' })
})

test('si falla el guardado y también su registro, se ve el primer error', async (t) => {
  const base = await carpeta(t)
  const errores = terminal(t)
  let veces = 0
  // El registro se escribe bien antes de empezar y falla después.
  const original = fs.writeFile as (...a: any[]) => Promise<void>
  t.mock.method(fs, 'writeFile', async (...a: any[]) => {
    if (/a\.txt/.test(String(a[0]))) throw new Error('el primero')
    if (/\.flowsketch\.json/.test(String(a[0])) && ++veces > 1) throw new Error('el segundo')
    return original(...a)
  })
  syncBuiltinESMExports()
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports() })
  await assert.rejects(guardarProyecto(vacio(), { 'a.txt': 'x' }, false, base), { message: 'el primero' })
  assert.match(errores(), /el segundo/)
})

test('no poder limpiar la carpeta temporal no anula la comprobación', { timeout: 100_000 }, async (t) => {
  const errores = terminal(t)
  let temporal = ''
  const arreglar = romper(t, 'rm', /revision-/, 'EBUSY', async (d) => { temporal = d })
  assert.equal(await comprobar(crearProyecto(vacio())), '')
  assert.match(errores(), /EBUSY: simulado/)
  arreglar()
  await rm(temporal, { recursive: true, force: true, maxRetries: 3 })
})

test('un registro ajeno no puede leer, escribir ni borrar fuera del proyecto', async (t) => {
  const base = await carpeta(t)
  const f = vacio()
  const destino = path.join(base, 'mi-flujo')
  const fuera = path.join(base, 'fuera')
  const intacto = path.join(fuera, 'intacto.txt')
  const huellaX = '2d711642b726b04401627ca9fbac32f5c8530fb1903cc4db02258717921a4881' // sha256 de «x»
  await mkdir(fuera)
  await writeFile(intacto, 'x')
  await mkdir(destino)
  const registrar = (archivos: unknown, flujo: unknown = f.id) => writeFile(path.join(destino, '.flowsketch.json'), typeof archivos === 'string' ? archivos : JSON.stringify({ flujo, archivos }))
  const guardar = (archivos: Record<string, string> = { 'a.txt': 'hola' }) => guardarProyecto(f, archivos, true, base)

  for (const ruta of ['../fuera/intacto.txt', '..\\fuera\\intacto.txt', intacto, intacto.replaceAll('\\', '/'), 'src/../../fuera/intacto.txt', './../fuera/intacto.txt', '.. /fuera/intacto.txt', 'a:b', '']) {
    await registrar({ [ruta]: huellaX })
    await assert.rejects(guardar(), Aviso, ruta)
  }
  for (const ruta of ['.env', '.ENV', '.env.local', '.credenciales/google.json', '.git/config', '.respaldo/x/a.ts', 'node_modules/x/index.js', 'src/.env']) {
    await registrar({ [ruta]: huellaX })
    await assert.rejects(guardar(), /está dañado/, ruta)
  }
  await registrar({ '.env.example': huellaX, '.gitignore': huellaX })
  assert.deepEqual(await guardar({}), { carpeta: destino })
  for (const malo of ['{', 'null', '[]', '{"flujo":1}', { a: 5 }, null]) {
    await registrar(malo)
    await assert.rejects(guardar(), Aviso, JSON.stringify(malo))
  }
  assert.deepEqual(await readdir(destino), ['.flowsketch.json'])

  // Uniones: en Windows no exigen permisos especiales.
  await symlink(fuera, path.join(destino, 'src'), 'junction')
  await registrar({ 'src/intacto.txt': huellaX })
  await assert.rejects(guardar(), Aviso)
  await registrar({})
  await assert.rejects(guardar({ 'src/intacto.txt': 'pisado', 'src/nuevo.txt': 'x' }), Aviso)
  await rm(path.join(destino, 'src'))

  await symlink(fuera, path.join(destino, '.respaldo'), 'junction')
  await writeFile(path.join(destino, 'a.txt'), 'a mano')
  await assert.rejects(guardar(), Aviso)
  assert.equal(await readFile(path.join(destino, 'a.txt'), 'utf8'), 'a mano')
  await rm(path.join(destino, '.respaldo'))

  await writeFile(path.join(fuera, '.flowsketch.json'), JSON.stringify({ flujo: f.id, archivos: { 'intacto.txt': huellaX } }))
  await symlink(fuera, path.join(base, 'enlazado'), 'junction')
  await assert.rejects(guardarProyecto({ ...f, nombre: 'enlazado' }, { 'a.txt': 'x' }, true, base), Aviso)

  assert.deepEqual((await readdir(fuera)).sort(), ['.flowsketch.json', 'intacto.txt'])
  assert.equal(await readFile(intacto, 'utf8'), 'x')

  // Un nombre heredado de los objetos de JavaScript es una ruta como otra cualquiera.
  await registrar({ constructor: huellaX })
  await writeFile(path.join(destino, 'constructor'), 'x')
  await guardar()
  assert.ok(!existsSync(path.join(destino, 'constructor')))
})

test('el editor solo se construye si falta o si su código es más nuevo', async (t) => {
  const raiz = await carpeta(t)
  for (const [r, s] of [['web/a/x.tsx', 100], ['shared/y.ts', 100], ['vite.config.ts', 100], ['package-lock.json', 100], ['dist/index.html', 200]] as const) {
    await mkdir(path.dirname(path.join(raiz, r)), { recursive: true })
    await writeFile(path.join(raiz, r), '')
    await utimes(path.join(raiz, r), s, s)
  }
  for (const r of ['web', 'web/a', 'shared']) await utimes(path.join(raiz, r), 100, 100)
  assert.equal(await hayQueConstruir(raiz), false)
  for (const r of ['web/a/x.tsx', 'shared/y.ts', 'vite.config.ts', 'package-lock.json', 'web/a']) {
    await utimes(path.join(raiz, r), 300, 300)
    assert.equal(await hayQueConstruir(raiz), true, r)
    await utimes(path.join(raiz, r), 100, 100)
  }
  await rm(path.join(raiz, 'dist'), { recursive: true })
  assert.equal(await hayQueConstruir(raiz), true)
})
