import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test, type TestContext } from 'node:test'
import { crearGrafo, crearProyecto } from '../server/codigo.ts'
import { crearServidor } from '../server/index.ts'
import { comprobar } from '../server/proyecto.ts'
import { vacio } from '../shared/ejemplos.ts'
import { leerAgente } from '../shared/agente.ts'
import { Aviso, leerFlujo, type Flujo } from '../shared/flujo.ts'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { EJEMPLOS } from './con-clave.ts'

async function carpeta(t: TestContext): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'flowsketch-recorrido-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  return dir
}

async function abrir(t: TestContext) {
  const datos = await carpeta(t)
  const servidor: Server = crearServidor({ datos })
  await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo))
  t.after(() => { servidor.closeAllConnections(); servidor.close() })
  const host = `127.0.0.1:${(servidor.address() as AddressInfo).port}`
  const pedir = (ruta: string, cuerpo?: unknown) =>
    new Promise<{ codigo: number; dato: any; texto: string }>((listo, fallar) => {
      const p = request({
        host: '127.0.0.1', port: host.split(':')[1], path: ruta, method: cuerpo ? 'POST' : 'GET',
        headers: { host, origin: `http://${host}`, ...(cuerpo ? { 'content-type': 'application/json' } : {}) },
      }, (r) => {
        let texto = ''
        r.setEncoding('utf8').on('data', (d: string) => { texto += d }).on('end', () => {
          let dato: unknown
          try { dato = JSON.parse(texto) } catch { /* no era JSON */ }
          listo({ codigo: r.statusCode!, dato, texto })
        })
      })
      p.on('error', fallar).end(cuerpo ? JSON.stringify(cuerpo) : undefined)
    })
  return { datos, pedir }
}

test('la carpeta del agente lee instrucciones y skills, y no sale de ella', async (t) => {
  const dir = await carpeta(t)
  await mkdir(path.join(dir, 'skills', 'resumen'), { recursive: true })
  await writeFile(path.join(dir, 'AGENTS.md'), 'Responde en español.')
  await writeFile(path.join(dir, 'skills', 'resumen', 'SKILL.md'), 'Resume en tres frases.')
  await writeFile(path.join(dir, 'notas.txt'), 'Esto no se lee.')
  const texto = await leerAgente(dir)
  assert.match(texto, /Responde en español/)
  assert.match(texto, /Resume en tres frases/)
  assert.doesNotMatch(texto, /Esto no se lee/)
})

test('un flujo guarda carpeta y petición, y un modelo antiguo hereda la carpeta del agente', () => {
  const f = vacio()
  const leido = leerFlujo({ ...f, carpeta: 'C:\\flujos\\mio', peticion: 'Resume el texto' })
  assert.equal(leido.carpeta, 'C:\\flujos\\mio')
  assert.equal(leido.peticion, 'Resume el texto')
  assert.throws(() => leerFlujo({ ...f, carpeta: 'relativa' }), Aviso)
  const conModelo = EJEMPLOS[0]!.crear()
  const viejo = leerFlujo({ ...conModelo, agente: 'C:\\agentes\\uno' })
  assert.equal(viejo.nodos.find((n) => n.tipo === 'modelo')!.config.agente, 'C:\\agentes\\uno')
  assert.ok(!('agente' in viejo))
})

test('guardar en una carpeta de fuera y abrirla de nuevo conserva el flujo', { timeout: 60_000 }, async (t) => {
  const { pedir } = await abrir(t)
  const fuera = await carpeta(t)
  const f: Flujo = { ...vacio(), carpeta: fuera, peticion: 'Haz un resumen' }
  const guardado = await pedir('/api/flujos', { flujo: f })
  assert.equal(guardado.codigo, 200)
  assert.equal(typeof guardado.dato.carpeta, 'string')
  assert.ok(guardado.dato.carpeta.toLowerCase().includes(path.basename(fuera).toLowerCase()))
  const disco = JSON.parse(await readFile(path.join(fuera, 'flujo.json'), 'utf8'))
  assert.equal(disco.peticion, 'Haz un resumen')
  const abierto = await pedir('/api/abrir-carpeta', { carpeta: fuera })
  assert.equal(abierto.codigo, 200)
  assert.equal(abierto.dato.nombre, f.nombre)
  assert.equal(abierto.dato.carpeta, guardado.dato.carpeta)
  assert.equal(abierto.dato.peticion, 'Haz un resumen')
})

test('el código creado usa la carpeta o el enlace del nodo Modelo', async () => {
  const f = EJEMPLOS[0]!.crear()
  f.nodos.find((n) => n.tipo === 'modelo')!.config.agente = 'C:\\agentes\\uno'
  const grafo = crearGrafo(f)
  assert.match(grafo, /"C:\\\\agentes\\\\uno"/)
  assert.ok(crearProyecto(f)['src/lib/agente.ts'])
  assert.equal(await comprobar(crearProyecto(f)), '')
  f.nodos.find((n) => n.tipo === 'modelo')!.config.agente = 'https://example.com/AGENTS.md'
  assert.match(crearGrafo(f), /https:\/\/example.com\/AGENTS.md/)
})

test('un enlace privado no vale como carpeta del agente', async () => {
  await assert.rejects(() => leerAgente('https://127.0.0.1/AGENTS.md'), /público/)
})
