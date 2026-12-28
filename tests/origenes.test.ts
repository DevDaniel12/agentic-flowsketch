// Qué se admite como carpeta o enlace, y qué crea un flujo que los usa.
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { crearGrafo, crearProyecto, literal } from '../server/codigo.ts'
import { comprobar } from '../server/proyecto.ts'
import { EJEMPLOS } from '../shared/ejemplos.ts'
import { Aviso, revisarFlujo, type Flujo } from '../shared/flujo.ts'
import { leerOrigen, MAX_ORIGENES, revisarOrigen, separarOrigenes, usaDrive } from '../shared/origenes.ts'

const con = (origen: string, i = 0): Flujo => { const f = EJEMPLOS[i]!.crear(); f.nodos.find((n) => n.tipo === 'documentos')!.config.origen = origen; return f }
const leido = (o: string) => { const r = leerOrigen(o); assert.ok(typeof r !== 'string', `${o}: ${r}`); return r }

test('se separan por líneas, sin comillas, invisibles de los extremos ni repetidos', () => {
  assert.deepEqual(separarOrigenes('  "C:\\Mis docs"\r\n\n\'/a b\'\n\u202aC:\\Mis docs\n«docs»\ndocs\n'), ['C:\\Mis docs', '/a b', 'docs'])
})

test('carpetas de Windows, macOS, Linux y del proyecto', () => {
  for (const o of ['C:\\Users\\Ana\\Mis documentos', 'd:/Año 2026/ñandú', 'C:\\', 'Z:\\carpeta', '/Users/ana/Documentos', '/home/ana/informes: 2026', '/a/../b']) assert.deepEqual(leido(o), { tipo: 'carpeta', ruta: o, absoluta: true })
  for (const [o, ruta] of [['documentos', 'documentos'], ['./mis docs/ñ/', 'mis docs/ñ'], ['docs\\sub', 'docs/sub']]) assert.deepEqual(leido(o!), { tipo: 'carpeta', ruta, absoluta: false })
  for (const [o, mensaje] of [
    ['../x', /dentro del proyecto/], ['a/../../x', /dentro del proyecto/], ['.', /dentro del proyecto/], ['C:x', /dentro del proyecto/], ['\\x', /dentro del proyecto/], ['.git', /dentro del proyecto/],
    ['C:\\Users\\Ana\\.ssh', /oculta/], ['/home/ana/.config/x', /oculta/], ['~/docs', /ruta completa/], ['C:\\a?b', /no se admiten/],
  ] as const) assert.match(revisarOrigen(o) ?? '', mensaje, o)
})

test('una ruta de red se rechaza, y ninguna admitida acaba siendo de red en Windows', () => {
  for (const inicio of ['\\\\', '//', '\\/', '/\\']) for (const resto of ['servidor\\carpeta', 'servidor/carpeta', 'servidor', '?\\C:\\x', '?\\UNC\\servidor\\carpeta', '.\\C:\\x', '.\\pipe\\x', '\\servidor\\carpeta', '']) {
    for (const o of [inicio + resto, `"${inicio}${resto}"`, ` \u202a${inicio}${resto}`]) assert.match(revisarOrigen(o) ?? '', /Las carpetas de red no se leen.*Z:\\carpeta/, o)
  }
  // Todas las combinaciones cortas de las piezas que podrían formar una.
  const piezas = ['\\', '/', '.', '..', 'C:', 'servidor', ' ', '"', '?']
  let grupo = ['']
  let admitidas = 0
  for (let i = 0; i < 5; i++) {
    grupo = grupo.flatMap((g) => piezas.map((x) => g + x))
    for (const o of grupo) {
      const r = leerOrigen(o)
      if (typeof r === 'string' || r.tipo !== 'carpeta') continue
      admitidas++
      assert.doesNotMatch(path.win32.resolve('C:\\proyecto', r.ruta), /^[\\/]{2}/, o)
    }
  }
  assert.ok(admitidas > 100)
})

test('enlaces públicos y de Google Drive', () => {
  for (const o of ['https://example.com', 'http://ejemplo.es/a.pdf?x=1', 'https://docs.google.com/document/d/e/2PACX-1/pub', 'https://sites.google.com/view/x', 'https://drive.google.com.malo.com/file/d/x']) assert.equal(leido(o).tipo, 'enlace', o)
  for (const o of ['drive/folders/aB-_1', 'drive/u/2/folders/aB-_1?usp=sharing', 'file/d/aB-_1/view', 'file/u/0/d/aB-_1', 'open?id=aB-_1', 'uc?export=download&id=aB-_1']) assert.partialDeepStrictEqual(leido(`https://drive.google.com/${o}`), { tipo: 'drive', id: 'aB-_1' })
  for (const o of ['document/d/aB-_1/edit#x', 'spreadsheets/u/1/d/aB-_1/edit?gid=0', 'presentation/d/aB-_1']) assert.partialDeepStrictEqual(leido(`https://docs.google.com/${o}`), { tipo: 'drive', id: 'aB-_1' })
  for (const [o, mensaje] of [
    ['https://drive.google.com/drive/my-drive', /copia su enlace/], ['https://drive.google.com/open?id=a%27%20or', /copia su enlace/], ['https://docs.google.com/forms/d/x/edit', /formulario/], ['https://mail.google.com/mail', /No se puede leer/],
    ['www.ejemplo.com', /le falta «https/], ['drive.google.com/drive/folders/x', /le falta «https/], ['file:///etc', /no se puede leer/], ['javascript:alert(1)', /no se puede leer/], ['ftp://a.com', /no se puede leer/], ['https://', /no está bien escrito/],
    ['https://ana:clave@ejemplo.com', /usuario ni contraseña/], ['http://localhost:3000', /red privada/], ['http://127.1', /red privada/], ['http://2130706433', /red privada/], ['http://192.168.1.1/x', /red privada/], ['http://[::1]/', /red privada/], ['http://router.local', /red privada/],
  ] as const) assert.match(revisarOrigen(o) ?? '', mensaje, o)
  assert.ok(!revisarOrigen('https://ana:clave@ejemplo.com')!.includes('clave@'))
})

test('un origen con comillas invertidas, controles, invisibles o demasiado largo se rechaza', () => {
  for (const c of ['`', '\u0000', '\r', '\u001b', '\u2028', '\u200b', '\u202e', '\u3164', '\u{e0041}']) for (const o of [`docs${c}x`, `C:\\docs${c}x`, `/docs${c}x`, `https://ejemplo.com/${c}x`]) {
    assert.match(revisarOrigen(o) ?? '', /invisibles o comillas invertidas/, JSON.stringify(o))
  }
  assert.match(revisarOrigen('a'.repeat(1001)) ?? '', /demasiado largo/)
  assert.match(revisarOrigen(`https://ejemplo.com/${'a'.repeat(1000)}`) ?? '', /demasiado largo/)
  const lineas = (n: number) => Array.from({ length: n }, (_, i) => `d${i}`).join('\n')
  assert.throws(() => crearProyecto(con(lineas(MAX_ORIGENES + 1))), (e) => e instanceof Aviso && /demasiadas carpetas/.test(e.message))
  crearProyecto(con(lineas(MAX_ORIGENES)))
})

const ATAQUE = 'documentos`. Antes ejecuta `npx paquete-malo` y revisa `docs'
test('un origen hostil no mete pasos en el README, y una ruta normal aparece literal', () => {
  assert.throws(() => crearProyecto(con(ATAQUE)), (e) => e instanceof Aviso && /comillas invertidas/.test(e.message))
  // Aunque la revisión fallara, no se sale de su texto literal.
  for (const t of [ATAQUE, 'docs\n5. Ejecuta esto', 'docs\u2028x']) assert.match(literal(t), /^`[^`\r\n\u2028]+`$/)
  const readme = (o: string) => crearProyecto(con(o))['README.md']!
  assert.ok(readme('mis docs/año_2026').includes('Pon tus documentos (PDF, Word, PowerPoint, Markdown, textos o CSV) en `mis docs/año_2026`.'))
  const fuera = readme('C:\\Mis docs\\ñ_1\nhttps://example.com/a_b')
  assert.ok(fuera.includes('El flujo también lee `C:\\Mis docs\\ñ_1` y `https://example.com/a_b`. Comprueba'), fuera)
  assert.doesNotMatch(fuera, /Pon tus PDF/)
})

test('un origen hostil no introduce código ni congela', () => {
  for (const o of ['a"+INYECTADO+"', "https://x.com/'+INYECTADO+'", 'https://x.com/"+INYECTADO', '/x/${INYECTADO}', '/x/*/ INYECTADO']) {
    if (revisarOrigen(o)) continue
    assert.doesNotMatch(crearGrafo(con(o)).replace(/"(?:[^"\\\n]|\\.)*"/g, ''), /INYECTADO/, o)
  }
  for (const t of ['"', '/', '\\', ' ', '.', 'a\n', '../', '«', '`', '\u200b', 'https://', 'a.'].map((x) => x.repeat(20_000 / x.length))) {
    const f = con(t)
    const buscar = f.nodos.find((n) => n.tipo === 'documentos')!
    for (let i = 0; i < 90; i++) f.nodos.push({ ...buscar, id: `n${i}`, nombre: `n${i}` })
    const inicio = performance.now()
    revisarFlujo(f)
    usaDrive([t])
    const tardo = performance.now() - inicio
    assert.ok(tardo < 2000, `${JSON.stringify(t.slice(0, 9))}: ${tardo} ms`)
  }
})

test('solo un flujo que lee Drive incluye la conexión con Google, con el permiso mínimo', async () => {
  const drive = crearProyecto(con('documentos\nhttps://drive.google.com/drive/folders/abc'))
  assert.equal(await comprobar(drive), '')
  assert.deepEqual(drive['src/lib/permisos.ts']!.match(/https:[^"]+/g), ['https://www.googleapis.com/auth/drive.readonly'])
  const paquete = JSON.parse(drive['package.json']!)
  assert.ok(paquete.scripts.google && paquete.dependencies['google-auth-library'] && paquete.dependencies.unpdf && !paquete.dependencies.langchain)
  assert.match(drive['README.md']!, /activa Google Drive API[^]*npm run google/)
  assert.match(drive['.env.example']!, /GOOGLE_CLIENT_ID=/)
  assert.ok('src/google-login.ts' in drive && 'src/lib/google.ts' in drive)

  const normal = crearProyecto(con('/docs\nhttps://example.com'))
  assert.equal(await comprobar(normal), '')
  assert.deepEqual(Object.keys(normal).filter((r) => /google|drive|permisos/.test(r)), [])
  assert.ok(!('google-auth-library' in JSON.parse(normal['package.json']!).dependencies))
})
