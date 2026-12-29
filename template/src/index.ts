// Ejecuta el flujo en la terminal: pregunta, pide aprobaciones y muestra el resultado.
import path from 'node:path'
import { createInterface } from 'node:readline'
import { Command, GraphRecursionError, INTERRUPT, isInterrupted } from '@langchain/langgraph'
import type { Peticion } from './lib/aprobacion.ts'
import { CARPETA, entregar } from './lib/salida.ts'
import { cerrar, FORMATOS, grafo, MAX_PASOS, PREGUNTA, preparar as prepararNavegadores } from './grafo.ts'

// Un correo o una página no puede usar códigos de terminal para ocultar lo que se aprueba.
const limpio = (t: string) => t.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')

const terminal = createInterface({ input: process.stdin, output: process.stdout })
let cerrada = false
terminal.once('close', () => { cerrada = true })
let aMedias = false
process.stdin.on('data', (datos) => { aMedias = !/[\r\n]$/.test(String(datos)) })

/**
 * Lee una respuesta. Un texto pegado llega como varias líneas seguidas: se juntan hasta que pasa un momento sin nada
 * nuevo y la última línea está completa. Si la entrada se cierra, devuelve lo leído; vacío nunca aprueba nada.
 */
const leer = (texto: string) => new Promise<string>((listo) => {
  if (cerrada) return listo('')
  const lineas: string[] = []
  let espera: NodeJS.Timeout | undefined
  const acabar = () => {
    clearTimeout(espera)
    terminal.off('line', anotar).off('close', acabar)
    listo(lineas.join('\n'))
  }
  const anotar = (linea: string) => {
    lineas.push(linea)
    terminal.setPrompt('')
    clearTimeout(espera)
    espera = setTimeout(() => { if (!aMedias) acabar() }, 200)
  }
  terminal.on('line', anotar).on('close', acabar)
  terminal.setPrompt(texto)
  terminal.prompt()
})

// Ctrl+C: ningún paso nuevo empieza y el programa termina. Un segundo Ctrl+C no espera a cerrar el navegador.
const parada = new AbortController()
const detenido = new Promise<never>((_, fallar) => parada.signal.addEventListener('abort', () => fallar(parada.signal.reason)))
const detener = () => (parada.signal.aborted ? process.exit(130) : parada.abort(new Error('lo detuviste con Ctrl+C.')))
terminal.on('SIGINT', detener)
process.on('SIGINT', detener)

async function ejecutar(): Promise<string> {
  const entrada = process.argv.slice(2).join(' ') || (await leer(`${PREGUNTA}\n> `))
  await prepararNavegadores()
  const config = { configurable: { thread_id: crypto.randomUUID() }, recursionLimit: MAX_PASOS, signal: parada.signal }
  let estado = await grafo.invoke({ entrada }, config)
  while (isInterrupted<Peticion>(estado)) {
    const respuestas: Record<string, { aprobado: boolean; detalle: string }> = {}
    for (const { id, value } of estado[INTERRUPT]) {
      console.log(`\n── ${limpio(value!.titulo)} ──\n${limpio(value!.detalle)}\n`)
      const respuesta = await leer('¿Aprobar? Escribe «si» para aprobar: ')
      respuestas[id!] = { aprobado: /^\s*s[ií]\s*$/i.test(respuesta), detalle: value!.detalle }
    }
    estado = await grafo.invoke(new Command({ resume: respuestas }), config)
  }
  const entregas = await entregar(estado, FORMATOS)
  return entregas.map(({ titulo, texto, archivo, aviso }) => [...(entregas.length > 1 ? [`${titulo}:`] : []), texto, ...(aviso ? [`\nAviso: ${aviso}`] : []), ...(archivo ? [`\nGuardado en ${path.join(CARPETA, archivo)}`] : [])].join('\n')).join('\n\n')
}

try {
  console.log(`\n${limpio(await Promise.race([ejecutar(), detenido]))}`)
} catch (error) {
  const motivo = error instanceof GraphRecursionError
    ? `pasó el límite de ${MAX_PASOS} pasos. Puede que dé vueltas sin fin: revisa en el dibujo qué condición termina cada vuelta.`
    : error instanceof Error ? error.message : error
  const mensaje = `\nEl flujo se detuvo: ${motivo}\n`
  await new Promise((listo) => process.stderr.write(mensaje, listo))
  process.exitCode = 1
} finally {
  // Si el navegador no se deja cerrar, el programa termina igual.
  await cerrar().catch(() => {})
  // Sale sin cerrar antes la entrada, que contaría como una respuesta vacía.
  if (parada.signal.aborted) process.exit(130)
  terminal.close()
}
