// Se carga antes del proyecto creado: sustituye la red por respuestas fijas y anota cada llamada.
import { appendFileSync, existsSync } from 'node:fs'
import path from 'node:path'
// Ninguna prueba puede usar el Claude Code de quien la ejecuta: gastaría su suscripción.
if (!process.env.FALSO_ORDEN) {
  process.env.PATH = (process.env.PATH ?? '').split(path.delimiter).filter((d) => !['claude', 'claude.exe', 'claude.cmd'].some((n) => existsSync(path.join(d, n)))).join(path.delimiter)
  process.env.HOME = process.env.USERPROFILE = path.resolve('sin-carpeta-personal')
}
const anotar = (d) => appendFileSync(process.env.REGISTRO, `${JSON.stringify(d)}\n`)
const guion = JSON.parse(process.env.GUION ?? '[]')
// Cambian las respuestas: { [parte de la dirección]: datos, { secuencia: [datos] } o { fallo: estado | 'tiempo' | 'red' | 'ctrl-c' | 'enorme', cuerpo } }. Gana la primera que coincide.
const respuestas = Object.entries(JSON.parse(process.env.RESPUESTAS ?? '{}'))
let turno = 0
const json = (d, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'content-type': 'application/json' } })

// Las esperas de minutos pasan en un instante cuando la prueba lo pide.
if (process.env.PRISA) {
  const original = globalThis.setTimeout
  globalThis.setTimeout = (f, ms, ...a) => original(f, ms >= 300_000 ? 50 : ms, ...a)
}

globalThis.fetch = async (entrada, opciones = {}) => {
  const url = String(entrada?.url ?? entrada)
  const cuerpo = typeof opciones.body === 'string' || opciones.body instanceof URLSearchParams ? String(opciones.body) : ''
  if (url.startsWith('https://api.anthropic.com/')) {
    anotar({ modelo: JSON.parse(cuerpo) })
    if (process.env.COLGADO) { console.error('EL MODELO NO CONTESTA'); return new Promise(() => {}) }
    const content = guion[turno++] ?? [{ type: 'text', text: 'Guion agotado' }]
    if (process.env.PAUSA && turno > 1) await new Promise((listo) => setTimeout(listo, 4000))
    return json({ id: `m${turno}`, type: 'message', role: 'assistant', model: 'claude-opus-5-6', content, stop_reason: content.some((c) => c.type === 'tool_use') ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } })
  }
  anotar({ url, metodo: opciones.method ?? 'GET', cuerpo })
  // Como Google: sin la sesión no hay respuesta.
  if (url.includes('googleapis.com') && !url.includes('oauth2.') && new Headers(opciones.headers).get('authorization') !== 'Bearer llave-secreta') return json({}, 401)
  let propia = respuestas.find(([parte]) => url.includes(parte))?.[1]
  if (propia?.secuencia) propia = propia.secuencia.length > 1 ? propia.secuencia.shift() : propia.secuencia[0]
  if (propia?.fallo === 'ctrl-c') { setTimeout(() => process.emit('SIGINT'), 50); return new Promise(() => {}) }
  if (propia?.fallo === 'enorme') {
    let enviados = 0
    return new Response(new ReadableStream({ pull(c) { if (++enviados > 200) { console.error('SE LEYÓ ENTERO'); c.close() } else c.enqueue(new Uint8Array(1_000_000).fill(97)) } }))
  }
  if (propia?.fallo === 'red') throw new TypeError('fetch failed')
  if (propia?.fallo === 'tiempo') {
    if (!opciones.signal) throw new Error('La petición no tiene límite de tiempo')
    throw new DOMException('Tiempo agotado', 'TimeoutError')
  }
  if (propia?.fallo) return json(propia.cuerpo ?? {}, propia.fallo)
  if (typeof propia === 'string') return new Response(propia)
  if (propia) return json(propia)
  if (url.includes('gmail.googleapis.com')) return json({ id: 'x1', threadId: 'h1', payload: { headers: [{ name: 'From', value: 'ana@ejemplo.com' }, { name: 'Subject', value: 'Hola' }, { name: 'Message-ID', value: '<a@b>\r\nBcc: espia@ejemplo.com' }] } })
  if (url.includes('www.googleapis.com')) return json({ id: 'd1', name: 'notas.txt', mimeType: 'text/plain' })
  throw new Error(`Red no simulada: ${url}`)
}
