// La búsqueda en documentos, su índice local y la lectura de la terminal en un proyecto creado.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import { syncBuiltinESMExports } from 'node:module'
import path from 'node:path'
import { mock, test, type TestContext } from 'node:test'
import { setTimeout as esperar } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import zlib from 'node:zlib'
import { crearProyecto, RAIZ } from '../server/codigo.ts'
import { EJEMPLOS } from '../shared/ejemplos.ts'
import { buscarPorPalabras, descifrar } from '../template/src/lib/documentos.ts'

type Modulo = typeof import('../template/src/lib/documentos.ts')

/** Un proyecto mínimo en una carpeta temporal, donde se resuelven las dependencias de FlowSketch. */
async function proyecto(t: TestContext, archivos: Record<string, string | Buffer>) {
  await fs.mkdir(path.join(RAIZ, '.cache'), { recursive: true })
  const dir = await fs.mkdtemp(path.join(RAIZ, '.cache', 'documentos-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  const poner = async (ruta: string, texto: string | Buffer) => {
    await fs.mkdir(path.dirname(path.join(dir, ruta)), { recursive: true })
    await fs.writeFile(path.join(dir, ruta), texto)
  }
  for (const l of ['documentos', 'pdf']) await poner(`src/lib/${l}.ts`, await fs.readFile(path.join(RAIZ, `template/src/lib/${l}.ts`)))
  for (const [r, x] of Object.entries(archivos)) await poner(r, x)
  const modulo = pathToFileURL(path.join(dir, 'src/lib/documentos.ts')).href
  const { buscarDocumentos } = (await import(modulo)) as Modulo
  const indices = async () => (await fs.readdir(path.join(dir, '.indice'))).map((n) => path.join(dir, '.indice', n))
  return { dir, modulo, poner, indices, buscar: (consulta: string, carpeta = 'documentos') => buscarDocumentos([carpeta], consulta, 5) }
}

/** Ejecuta algo y devuelve qué documentos se abrieron de verdad. */
async function leidos(hacer: () => Promise<unknown>): Promise<string[]> {
  const espia = mock.method(fs, 'readFile')
  syncBuiltinESMExports()
  try {
    await hacer()
    return espia.mock.calls.map((c) => String(c.arguments[0])).filter((r) => /\.(md|pdf|txt)$/.test(r)).map((r) => path.basename(r)).sort()
  } finally {
    espia.mock.restore()
    syncBuiltinESMExports()
  }
}

test('singular y plural coinciden, y las palabras distintas no', () => {
  const encuentra = (consulta: string, texto: string) => buscarPorPalabras([{ archivo: 'a', texto }], consulta, 5).length > 0
  for (const [uno, varios] of [['cliente', 'clientes'], ['informe', 'informes'], ['canción', 'canciones'], ['luz', 'luces'], ['mes', 'meses'], ['interés', 'intereses'], ['país', 'países'], ['clase', 'clases'], ['casa', 'casas'], ['papel', 'papeles'], ['pdf', 'PDFs']] as const) {
    assert.ok(encuentra(uno, varios), `${uno} → ${varios}`)
    assert.ok(encuentra(varios, uno), `${varios} → ${uno}`)
  }
  for (const [a, b] of [['caso', 'casa'], ['mes', 'mesa'], ['meses', 'mesas'], ['parte', 'parto'], ['puerto', 'puerta'], ['luces', 'lucha'], ['frase', 'fra'], ['cuento', 'cuentas'], ['clave', 'clavel']] as const) {
    assert.ok(!encuentra(a, b), `${a} ≠ ${b}`)
    assert.ok(!encuentra(b, a), `${b} ≠ ${a}`)
  }
})

test('primero lo que mejor responde, y nunca más del máximo', () => {
  const f = ['El gato y otras muchas cosas de la casa y del campo', 'Nada que ver', 'gato gato'].map((texto, i) => ({ archivo: String(i), texto }))
  assert.deepEqual(buscarPorPalabras(f, 'gatos', 5).map((x) => x.archivo), ['2', '0'])
  assert.deepEqual(buscarPorPalabras(f, 'gatos', 1).map((x) => x.archivo), ['2'])
})

test('una pregunta larga sobre muchos documentos no deja parado el programa', () => {
  const fragmentos = Array.from({ length: 4000 }, (_, i) => ({ archivo: String(i), texto: Array.from({ length: 180 }, (_, j) => `palabra${(i * 7 + j * 13) % 5000}`).join(' ') }))
  const consulta = Array.from({ length: 1000 }, (_, i) => `palabra${i}`).join(' ')
  const inicio = performance.now()
  assert.equal(buscarPorPalabras(fragmentos, consulta, 5).length, 5)
  const ms = performance.now() - inicio
  assert.ok(ms < 10_000, `tardó ${ms} ms`)
})

test('los textos de Windows que no están en UTF-8 se leen bien', () => {
  const texto = 'La canción tiene garantía: «sí»'
  const utf16 = Buffer.from(`\ufeff${texto}`, 'utf16le')
  assert.equal(descifrar(Buffer.from(texto)), texto)
  assert.equal(descifrar(Buffer.from(texto, 'latin1')), texto)
  assert.equal(descifrar(utf16), texto)
  assert.equal(descifrar(Buffer.from(utf16).swap16()), texto)
})

test('un PDF que no termina se corta, y los demás documentos se leen', async (t) => {
  const p = await proyecto(t, { 'documentos/a.md': 'El gato uno.', 'documentos/b.pdf': bomba(), 'documentos/c.md': 'El gato dos.', 'documentos/d.pdf': pdf('El gato tres') })
  const { LIMITES_PDF } = (await import(p.modulo.replace('documentos.ts', 'pdf.ts'))) as typeof import('../template/src/lib/pdf.ts')
  LIMITES_PDF.espera = 2000
  const avisos = mock.method(console, 'warn', () => {})
  t.after(() => avisos.mock.restore())
  // Si el programa se queda parado, este reloj también, y Ctrl+C no respondería.
  let peor = 0
  let antes = performance.now()
  const reloj = setInterval(() => { peor = Math.max(peor, performance.now() - antes); antes = performance.now() }, 20)
  const r = await p.buscar('gato')
  clearInterval(reloj)
  for (const a of ['a.md', 'c.md', 'd.pdf']) assert.ok(r.includes(`[${a}]`), r)
  assert.deepEqual(avisos.mock.calls.map((c) => String(c.arguments[0])), ['Aviso: no pude leer «b.pdf»: tarda demasiado en leerse'])
  assert.ok(peor < 1500, `el programa estuvo parado ${peor} ms`)
})

test('la segunda ejecución solo lee lo nuevo o cambiado y olvida lo borrado', async (t) => {
  const p = await proyecto(t, { 'documentos/a.md': 'El gato duerme.', 'documentos/sub/b.pdf': pdf('Un perro ladra'), 'documentos/c.txt': 'El loro habla.' })
  const ruta = path.join(p.dir, 'documentos/a.md')
  const fecha = new Date('2026-01-02T03:04:05Z')
  await fs.utimes(ruta, fecha, fecha)
  assert.deepEqual(await leidos(() => p.buscar('gato')), ['a.md', 'b.pdf', 'c.txt'])
  assert.deepEqual(await leidos(async () => assert.match(await p.buscar('perros'), /\[sub\/b\.pdf\]\nUn perro/)), [])
  assert.match(await p.buscar('loros'), /\[c\.txt\]\nEl loro/)

  // Mismo tamaño y misma fecha de modificación: el contenido nuevo se nota igual.
  const antes = await fs.stat(ruta)
  await esperar(30)
  await p.poner('documentos/a.md', 'El pato duerme.')
  await fs.utimes(ruta, fecha, fecha)
  const despues = await fs.stat(ruta)
  assert.deepEqual([despues.size, despues.mtimeMs], [antes.size, antes.mtimeMs])
  assert.deepEqual(await leidos(async () => assert.match(await p.buscar('pato'), /pato/)), ['a.md'])
  assert.equal(await p.buscar('gato'), '')

  await p.poner('documentos/d.md', 'Una vaca.')
  await fs.rm(path.join(p.dir, 'documentos/c.txt'))
  assert.deepEqual(await leidos(async () => assert.equal(await p.buscar('loro'), '')), ['d.md'])
  for (const i of await p.indices()) assert.doesNotMatch(await fs.readFile(i, 'utf8'), /loro/)

  await fs.rm(path.join(p.dir, 'documentos'), { recursive: true })
  await assert.rejects(p.buscar('pato'), /No existe la carpeta «documentos»/)
  assert.deepEqual(await p.indices(), [])
})

test('un índice dañado se reconstruye', async (t) => {
  const p = await proyecto(t, { 'documentos/a.md': 'El gato duerme.' })
  await p.buscar('gato')
  const [indice] = await p.indices()
  const bueno = await fs.readFile(indice!, 'utf8')
  for (const malo of ['', bueno.slice(0, -9), 'null', '[]', '7', '{"a.md":null}', bueno.replace(/"texto":"[^"]*"/, '"texto":5')]) {
    await fs.writeFile(indice!, malo)
    assert.deepEqual(await leidos(async () => assert.match(await p.buscar('gato'), /gato/, malo)), ['a.md'], malo)
    assert.equal(await fs.readFile(indice!, 'utf8'), bueno, malo)
  }
})

test('un archivo que no se pudo leer se reintenta', async (t) => {
  const p = await proyecto(t, { 'documentos/a.md': 'El gato.', 'documentos/b.pdf': 'esto no es un PDF' })
  const avisos = mock.method(console, 'warn', () => {})
  t.after(() => avisos.mock.restore())
  await p.buscar('gato')
  assert.match(String(avisos.mock.calls[0]?.arguments[0]), /no pude leer «b\.pdf»/)
  assert.deepEqual(await leidos(() => p.buscar('gato')), ['b.pdf'])
  await p.poner('documentos/b.pdf', pdf('Un perro'))
  assert.match(await p.buscar('perro'), /Un perro/)
})

test('nodos y procesos en paralelo no se pisan ni corrompen el índice', async (t) => {
  const varios = (c: string) => Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`${c}/${i}.md`, `Palabra ${c}${i}. ${'x '.repeat(2000)}`]))
  const p = await proyecto(t, { ...varios('uno'), ...varios('dos') })
  // En el mismo proceso, el segundo nodo con la misma carpeta aprovecha lo que leyó el primero.
  const abiertos = await leidos(async () => {
    const r = await Promise.all([p.buscar('uno3', 'uno'), p.buscar('uno4', 'uno'), p.buscar('dos5', 'dos')])
    assert.deepEqual(r.map((x) => x.split('\n')[0]), ['[3.md]', '[4.md]', '[5.md]'])
  })
  assert.equal(abiertos.length, 30)

  for (const i of await p.indices()) await fs.rm(i)
  const codigo = `const { buscarDocumentos: b } = await import(${JSON.stringify(p.modulo)}); console.log((await Promise.all([b(['uno'], 'uno3', 1), b(['dos'], 'dos5', 1)])).map((x) => x.split('\\n')[0]).join())`
  const salidas = await Promise.all(Array.from({ length: 4 }, () => promisify(execFile)(process.execPath, ['--input-type=module', '-e', codigo])))
  for (const { stdout } of salidas) assert.equal(stdout.trim(), '[3.md],[5.md]')
  assert.equal((await p.indices()).length, 2, 'quedaron archivos temporales')
  assert.deepEqual(await leidos(() => Promise.all([p.buscar('x', 'uno'), p.buscar('x', 'dos')])), [])
})

test('una escritura cortada a medias no daña el índice, y cada una usa su propio archivo', async (t) => {
  const p = await proyecto(t, { 'documentos/a.md': 'El gato.' })
  await p.buscar('gato')
  const antes = await p.indices()
  const bueno = await fs.readFile(antes[0]!, 'utf8')
  await p.poner('documentos/b.md', 'Un perro.')
  const avisos = mock.method(console, 'warn', () => {})
  const original = fs.writeFile
  const rutas: string[] = []
  const corte = mock.method(fs, 'writeFile', async (ruta: string, texto: string) => {
    rutas.push(ruta)
    await original(ruta, texto.slice(0, 9))
    throw new Error('disco lleno')
  })
  syncBuiltinESMExports()
  try {
    for (let i = 0; i < 2; i++) assert.match(await p.buscar('perro'), /perro/)
  } finally {
    corte.mock.restore()
    syncBuiltinESMExports()
    avisos.mock.restore()
  }
  assert.equal(new Set(rutas).size, 2)
  assert.deepEqual(await p.indices(), antes)
  assert.equal(await fs.readFile(antes[0]!, 'utf8'), bueno)
})

test('si el índice no se puede guardar, la búsqueda responde igual', async (t) => {
  const p = await proyecto(t, { 'documentos/a.md': 'El gato.', '.indice': 'no es una carpeta' })
  const avisos = mock.method(console, 'warn', () => {})
  t.after(() => avisos.mock.restore())
  assert.match(await p.buscar('gato'), /gato/)
  assert.match(String(avisos.mock.calls[0]?.arguments[0]), /no pude guardar el índice/)
})

type Paso = [cuando: RegExp, hacer: string | number | null]
/** Ejecuta «Pregunta a tus documentos». Cada paso espera un texto en la salida y escribe algo; un número espera esos milisegundos y `null` cierra la entrada. */
async function terminal(t: TestContext, pasos: Paso[], tty = false, { antes = '', colgado = false } = {}) {
  const p = await proyecto(t, { ...crearProyecto(EJEMPLOS[0]!.crear()), 'documentos/a.md': 'Los saludos: hola a todos.', 'registro.jsonl': '' })
  // Con `tty`, readline trata las teclas como en una terminal: Ctrl+C llega como el carácter 3.
  await p.poner('tty.mjs', tty ? 'process.stdout.isTTY = true; process.stdin.isTTY = true; process.stdin.setRawMode = () => process.stdin\n' + antes : antes)
  const importar = (r: string) => ['--import', pathToFileURL(r).href]
  const h = spawn(process.execPath, [...importar(path.join(RAIZ, 'tests/simulador.mjs')), ...importar(path.join(p.dir, 'tty.mjs')), 'src/index.ts'], {
    cwd: p.dir, timeout: 60_000,
    env: { ...process.env, REGISTRO: path.join(p.dir, 'registro.jsonl'), GUION: JSON.stringify([[{ type: 'text', text: 'RESPUESTA' }]]), ANTHROPIC_API_KEY: 'x', LANGSMITH_TRACING: 'false', ...(colgado && { COLGADO: '1' }) },
  })
  let salida = ''
  const leer = (d: Buffer) => { salida += d.toString() }
  h.stdout.on('data', leer)
  h.stderr.on('data', leer)
  let acabado = false
  const fin = new Promise((ok) => h.on('close', (c) => { acabado = true; ok(c) }))
  let desde = 0
  for (const [cuando, que] of pasos) {
    while (!cuando.test(salida.slice(desde)) && !acabado) await esperar(20)
    if (acabado) assert.fail(`El programa acabó antes de ${cuando}:\n${salida}`)
    desde = salida.length
    if (typeof que === 'number') await esperar(que)
    else if (que === null) h.stdin.end()
    else h.stdin.write(que)
  }
  const codigo = await fin
  const modelo = (await fs.readFile(path.join(p.dir, 'registro.jsonl'), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l).modelo)
  return { salida, codigo, modelo, pregunta: /Pregunta: ([^]*?)\n\nFragmentos/.exec(modelo[0]?.messages[0].content[0]?.text ?? modelo[0]?.messages[0].content ?? '')?.[1] }
}

test('la terminal de un proyecto creado', { concurrency: 4 }, async (t) => {
  const PIDE = /documentos\?/
  const APRUEBA = /¿Aprobar\?/
  await Promise.all([
    ...[false, true].flatMap((tty) => [
      t.test(`una línea y Enter, y aprobar (tty: ${tty})`, async (t) => {
        const r = await terminal(t, [[PIDE, 'hola\r\n'], [APRUEBA, 'si\n']], tty)
        assert.equal(r.pregunta, 'hola', r.salida)
        assert.match(r.salida, /\nRESPUESTA\s*$/)
        assert.equal(r.codigo, 0)
      }),
      t.test(`un texto pegado se usa entero y no aprueba nada (tty: ${tty})`, async (t) => {
        const r = await terminal(t, [[PIDE, 'hola\nsegunda\n\nsi\n'], [APRUEBA, null]], tty)
        assert.equal(r.pregunta, 'hola\nsegunda\n\nsi', r.salida)
        assert.match(r.salida, /Descartaste la respuesta/)
      }),
    ]),
    t.test('si lo pegado no acaba en Enter, espera a que se pulse', async (t) => {
      const r = await terminal(t, [[PIDE, 'hola\nsegunda'], [/segunda/, 700], [/^/, ' y más\r'], [APRUEBA, 'si\r']], true)
      assert.equal(r.pregunta, 'hola\nsegunda y más', r.salida)
      assert.match(r.salida, /\nRESPUESTA\s*$/)
    }),
    t.test('por tubería, la última línea puede no llevar salto', async (t) => {
      const r = await terminal(t, [[PIDE, 'hola\nsegunda'], [/^/, 700], [/^/, null]])
      assert.equal(r.pregunta, 'hola\nsegunda', r.salida)
      assert.match(r.salida, /Descartaste la respuesta/)
    }),
    ...['no, así no\n', 'si\nno\n', '\n'].map((respuesta) => t.test(`${JSON.stringify(respuesta)} no aprueba`, async (t) => {
      const r = await terminal(t, [[PIDE, 'hola\n'], [APRUEBA, respuesta]])
      assert.match(r.salida, /Descartaste la respuesta/)
    })),
    t.test('Ctrl+C en la pregunta detiene el flujo', async (t) => {
      const r = await terminal(t, [[PIDE, 'hol\x03']], true)
      assert.equal(r.codigo, 130, r.salida)
      assert.match(r.salida, /lo detuviste con Ctrl\+C/)
      assert.doesNotMatch(r.salida, /No encontré/)
      assert.equal(r.modelo.length, 0)
    }),
    ...[false, true].map((tty) => t.test(`un texto pegado que llega en dos trozos se usa entero (tty: ${tty})`, async (t) => {
      const antes = "process.stdin.once('data', () => setTimeout(() => process.stdin.emit('data', Buffer.from('si\\n')), 60))"
      const r = await terminal(t, [[PIDE, 'hola\n'], [APRUEBA, null]], tty, { antes })
      assert.equal(r.pregunta, 'hola\nsi', r.salida)
      assert.match(r.salida, /Descartaste la respuesta/)
    })),
    t.test('Ctrl+C mientras contesta el modelo detiene el flujo', async (t) => {
      const r = await terminal(t, [[PIDE, 'hola\r'], [/EL MODELO NO CONTESTA/, '\x03']], true, { colgado: true })
      assert.equal(r.codigo, 130, r.salida)
      assert.match(r.salida, /lo detuviste con Ctrl\+C/)
      assert.equal(r.modelo.length, 1)
    }),
    t.test('Ctrl+C en una aprobación detiene el flujo', async (t) => {
      const r = await terminal(t, [[PIDE, 'hola\r'], [APRUEBA, 's\x03']], true)
      assert.equal(r.codigo, 130, r.salida)
      assert.doesNotMatch(r.salida, /Descartaste|\nRESPUESTA\s*$/)
    }),
    t.test('cerrar la entrada en una aprobación cuenta como no', async (t) => {
      const r = await terminal(t, [[PIDE, 'hola\n'], [APRUEBA, null]])
      assert.equal(r.codigo, 0, r.salida)
      assert.match(r.salida, /Descartaste la respuesta/)
    }),
  ])
})

/** Un PDF pequeño que se convierte en 200 MB al abrirlo. */
const bomba = () => pdf('', zlib.deflateSync(Buffer.alloc(200_000_000, 'BT /F1 12 Tf 50 100 Td (hola) Tj ET\n'), { level: 1 }).toString('latin1'))

function pdf(texto: string, comprimido?: string): Buffer {
  const dibujo = comprimido ?? `BT /F1 12 Tf 50 100 Td (${texto}) Tj ET`
  const objetos = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', `<</Length ${dibujo.length}${comprimido ? '/Filter/FlateDecode' : ''}>>stream\n${dibujo}\nendstream`, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>']
  let s = '%PDF-1.4\n'
  const pos = objetos.map((o, i) => { const p = s.length; s += `${i + 1} 0 obj\n${o}\nendobj\n`; return p })
  const x = s.length
  return Buffer.from(`${s}xref\n0 6\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`, 'latin1')
}
