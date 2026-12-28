// Crear el código otra vez no pierde lo que alguien editó a mano.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test, { type TestContext } from 'node:test'
import { vacio } from '../shared/ejemplos.ts'
import type { Flujo } from '../shared/flujo.ts'
import type { IA } from '../server/ia.ts'
import { crearServidor } from '../server/index.ts'
import { buscarCambios, guardarProyecto } from '../server/proyecto.ts'

async function carpeta(t: TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), 'flowsketch-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}

test('VP5: lo editado a mano se avisa, no se toca sin permiso y queda en una copia', async (t) => {
  const base = await carpeta(t)
  const f = vacio()
  const destino = path.join(base, 'mi-flujo')
  const leer = (r: string) => readFile(path.join(destino, r), 'utf8')
  await guardarProyecto(f, { 'src/a.ts': 'uno', 'src/b.ts': 'dos', 'src/viejo.ts': 'tres' }, false, base)
  await writeFile(path.join(destino, 'src/a.ts'), 'mío')
  await writeFile(path.join(destino, 'src/viejo.ts'), 'también mío')
  await writeFile(path.join(destino, 'src/nuevo.ts'), 'mío desde el principio')
  await writeFile(path.join(destino, 'notas.txt'), 'nadie lo reemplaza')
  const nuevos = { 'src/a.ts': 'UNO', 'src/b.ts': 'DOS', 'src/nuevo.ts': 'CUATRO' }
  const editados = ['src/a.ts', 'src/viejo.ts', 'src/nuevo.ts']

  assert.deepEqual((await buscarCambios(f, nuevos, base)).cambiados, editados)
  assert.deepEqual(await guardarProyecto(f, nuevos, false, base), { cambiados: editados })
  assert.deepEqual([await leer('src/a.ts'), await leer('src/b.ts'), await leer('src/viejo.ts'), await leer('src/nuevo.ts')], ['mío', 'dos', 'también mío', 'mío desde el principio'])
  assert.ok(!existsSync(path.join(destino, '.respaldo')))

  const r = await guardarProyecto(f, nuevos, true, base)
  assert.ok('carpeta' in r && r.respaldo?.startsWith(path.join(destino, '.respaldo')))
  const copia = (x: string) => readFile(path.join(r.respaldo!, x), 'utf8')
  assert.deepEqual([await copia('src/a.ts'), await copia('src/viejo.ts'), await copia('src/nuevo.ts')], ['mío', 'también mío', 'mío desde el principio'])
  assert.deepEqual((await readdir(path.join(r.respaldo!, 'src'))).sort(), ['a.ts', 'nuevo.ts', 'viejo.ts'])
  assert.deepEqual([await leer('src/a.ts'), await leer('src/b.ts'), await leer('src/nuevo.ts'), await leer('notas.txt')], ['UNO', 'DOS', 'CUATRO', 'nadie lo reemplaza'])
  assert.ok(!existsSync(path.join(destino, 'src/viejo.ts')))

  // Ya no hay nada editado, y otra edición no pisa la copia anterior.
  assert.deepEqual(await guardarProyecto(f, nuevos, false, base), { carpeta: destino })
  await writeFile(path.join(destino, 'src/a.ts'), 'mío otra vez')
  const otra = await guardarProyecto(f, nuevos, true, base)
  assert.ok('carpeta' in otra && otra.respaldo !== r.respaldo)
  assert.equal(await copia('src/a.ts'), 'mío')
})

test('F18: el aviso llega antes de que trabaje la IA, y al confirmar trabaja una sola vez', { timeout: 60_000 }, async (t) => {
  const datos = await carpeta(t)
  let pedidas = 0
  const ia: IA = { nombre: 'simulada', async pedir() { pedidas++; throw new Error('hasta aquí') } }
  const errores = t.mock.method(console, 'error', () => {})
  const servidor = crearServidor({ datos, ia, instrucciones: true })
  await new Promise<void>((ok) => servidor.listen(0, '127.0.0.1', ok))
  t.after(() => { servidor.closeAllConnections(); servidor.close() })
  const url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`
  const crear = (flujo: Flujo, confirmar: boolean) => fetch(`${url}/api/codigo`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: url }, body: JSON.stringify({ flujo, confirmar }) })

  const f = vacio()
  f.nodos.push({ id: 'texto', tipo: 'prompt', nombre: 'Texto', x: 0, y: 0, config: { texto: '{{entrada}}' }, notas: '' })
  f.conexiones = [{ id: '', desde: 'inicio', salida: 'salida', hasta: 'texto' }, { id: '', desde: 'texto', salida: 'salida', hasta: 'fin' }]
  assert.equal((await crear(f, false)).status, 200)
  const grafo = path.join(datos, 'proyectos', 'mi-flujo', 'src', 'grafo.ts')
  await writeFile(grafo, '// mío')
  f.nodos.at(-1)!.notas = 'En mayúsculas'

  assert.deepEqual(await (await crear(f, false)).json(), { cambiados: ['src/grafo.ts'] })
  assert.equal(pedidas, 0)
  await crear(f, true)
  assert.equal(pedidas, 1)
  // La IA falló: el código de la persona sigue ahí.
  assert.equal(await readFile(grafo, 'utf8'), '// mío')
  assert.equal(errores.mock.callCount(), 1)
})
