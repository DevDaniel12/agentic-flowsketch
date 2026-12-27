// Ejecuta el flujo en la terminal: pregunta, pide aprobaciones y muestra el resultado.
import { createInterface } from 'node:readline/promises'
import { Command, INTERRUPT, isInterrupted } from '@langchain/langgraph'
import type { Peticion } from './lib/aprobacion.ts'
import { cerrar, grafo, PREGUNTA } from './grafo.ts'

// Un correo o una página no puede usar códigos de terminal para ocultar lo que se aprueba.
const limpio = (t: string) => t.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')

const terminal = createInterface({ input: process.stdin, output: process.stdout })
// Si la entrada se cierra, la respuesta queda vacía, y eso nunca aprueba nada.
const cierre = new Promise<string>((listo) => terminal.once('close', () => listo('')))
const leer = (texto: string) => Promise.race([cierre, terminal.question(texto).catch(() => '')])

try {
  const entrada = process.argv.slice(2).join(' ') || (await leer(`${PREGUNTA}\n> `))
  const config = { configurable: { thread_id: crypto.randomUUID() }, recursionLimit: 100 }
  let estado = await grafo.invoke({ entrada }, config)
  while (isInterrupted<Peticion>(estado)) {
    const respuestas: Record<string, { aprobado: boolean }> = {}
    for (const { id, value } of estado[INTERRUPT]) {
      console.log(`\n── ${limpio(value!.titulo)} ──\n${limpio(value!.detalle)}\n`)
      const respuesta = await leer('¿Aprobar? Escribe «si» para aprobar: ')
      respuestas[id!] = { aprobado: /^\s*s[ií]\s*$/i.test(respuesta) }
    }
    estado = await grafo.invoke(new Command({ resume: respuestas }), config)
  }
  console.log(`\n${limpio(estado.anterior)}`)
} catch (error) {
  console.error(`\nEl flujo se detuvo: ${error instanceof Error ? error.message : error}`)
  process.exitCode = 1
} finally {
  terminal.close()
  await cerrar()
}
