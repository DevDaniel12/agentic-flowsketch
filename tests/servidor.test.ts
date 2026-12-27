import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { setTimeout as esperar } from 'node:timers/promises'
import { funcionDe } from '../server/codigo.ts'
import type { IA } from '../server/ia.ts'
import { crearServidor, hayQueConstruir } from '../server/index.ts'
import { guardarProyecto } from '../server/proyecto.ts'
import { vacio } from '../shared/ejemplos.ts'
import { Aviso, type Flujo } from '../shared/flujo.ts'

async function carpeta(t: TestContext): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'flowsketch-prueba-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

async function abrir(t: TestContext, ia?: IA) {
  const datos = await carpeta(t)
  const servidor: Server = crearServidor({ datos, ia })
  await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo))
  t.after(() => { servidor.closeAllConnections(); servidor.close() })
  const host = `127.0.0.1:${(servidor.address() as AddressInfo).port}`
  const pedir = (ruta: string, { metodo = 'GET', cabeceras = {}, cuerpo, senal }: { metodo?: string; cabeceras?: Record<string, string>; cuerpo?: string; senal?: AbortSignal } = {}) =>
    new Promise<{ codigo: number; texto: string; dato: any }>((listo, fallar) => {
      const p = request({ host: '127.0.0.1', port: host.split(':')[1], path: ruta, method: metodo, headers: { host, ...cabeceras }, signal: senal, agent: false, timeout: 100_000 }, (r) => {
        let texto = ''
        r.setEncoding('utf8').on('data', (d: string) => { texto += d }).on('error', fallar).on('end', () => {
          let dato: unknown
          try { dato = JSON.parse(texto) } catch { /* no era JSON */ }
          listo({ codigo: r.statusCode!, texto, dato })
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
    for (const cabeceras of [{ origin: 'https://otra.com' }, { origin: 'null' }, { origin: 'http://127.0.0.1:1' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { host: 'otra.com' }, { host: `otra.com:${host.split(':')[1]}` }, { origin: propio, 'sec-fetch-site': 'cross-site' }]) {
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
  // Un envío cortado a mitad tampoco lo detiene.
  await new Promise<void>((listo) => {
    const p = request({ host: '127.0.0.1', port: host.split(':')[1], path: '/api/flujos', method: 'POST', headers: { host, origin: `http://${host}`, 'content-type': 'application/json', 'content-length': '100' } })
    p.on('error', () => {}).on('close', listo).write('{')
    setTimeout(() => p.destroy(), 50)
  })
  assert.equal((await pedir('/api/estado')).codigo, 200)
})

test('guardar, listar y reabrir no pierde nada, y un archivo dañado solo da un aviso', { timeout: 60_000 }, async (t) => {
  const { datos, pedir, enviar } = await abrir(t)
  const f = vacio()
  assert.deepEqual((await enviar('/api/flujos', { flujo: f })).dato, { archivo: 'mi-flujo' })
  assert.deepEqual((await pedir('/api/flujos/mi-flujo')).dato, f)
  assert.match((await enviar('/api/flujos', { flujo: vacio() })).dato.error, /ya usa ese nombre/)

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

test('cancelar evita que el proyecto se guarde', { timeout: 120_000 }, async (t) => {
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
  })
  f = vacio()
  f.nodos.push({ id: 'texto', tipo: 'prompt', nombre: 'Texto', x: 0, y: 0, config: { texto: '{{entrada}}' }, notas: 'En mayúsculas' })
  f.conexiones = [{ id: '', desde: 'inicio', salida: 'salida', hasta: 'texto' }, { id: '', desde: 'texto', salida: 'salida', hasta: 'fin' }]
  await assert.rejects(enviar('/api/codigo', { flujo: f }, corte.signal), { name: 'AbortError' })
  const proyecto = path.join(datos, 'proyectos')
  while (!revisado && !existsSync(proyecto)) await esperar(50)
  await esperar(100)
  assert.ok(!existsSync(proyecto))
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

  await mkdir(path.join(base, 'vacia'))
  assert.ok('carpeta' in await guardarProyecto({ ...f, nombre: 'vacia' }, { 'a.txt': 'x' }, false, base))
  await mkdir(path.join(base, 'ajena'))
  await writeFile(path.join(base, 'ajena', 'mio.txt'), 'x')
  await assert.rejects(guardarProyecto({ ...f, nombre: 'ajena' }, { 'a.txt': 'x' }, true, base), Aviso)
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
  for (const [r, s] of [['web/a/x.tsx', 100], ['shared/y.ts', 100], ['vite.config.ts', 100], ['dist/index.html', 200]] as const) {
    await mkdir(path.dirname(path.join(raiz, r)), { recursive: true })
    await writeFile(path.join(raiz, r), '')
    await utimes(path.join(raiz, r), s, s)
  }
  for (const r of ['web', 'web/a', 'shared']) await utimes(path.join(raiz, r), 100, 100)
  assert.equal(await hayQueConstruir(raiz), false)
  for (const r of ['web/a/x.tsx', 'shared/y.ts', 'vite.config.ts', 'web/a']) {
    await utimes(path.join(raiz, r), 300, 300)
    assert.equal(await hayQueConstruir(raiz), true, r)
    await utimes(path.join(raiz, r), 100, 100)
  }
  await rm(path.join(raiz, 'dist'), { recursive: true })
  assert.equal(await hayQueConstruir(raiz), true)
})
