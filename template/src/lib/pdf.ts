// Lee el texto de un PDF en un hilo aparte: uno dañado o hecho a mala idea puede no terminar nunca, y así se puede cortar.
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads'

/** Lo que puede gastar un PDF, como mucho. */
export const LIMITES_PDF = { espera: 60_000, memoria: 1_000_000_000 }

let hilo: Worker | undefined
let turno: Promise<unknown> = Promise.resolve()

/** El texto de un PDF. De uno en uno, y el mismo hilo sirve para todos. */
export function textoDePdf(datos: Uint8Array): Promise<string> {
  const lectura = turno.then(() => leer(datos))
  turno = lectura.catch(() => {})
  return lectura
}

function leer(datos: Uint8Array): Promise<string> {
  const h = (hilo ??= new Worker(new URL(import.meta.url), { workerData: 'leer-pdf' }))
  h.ref()
  return new Promise<string>((listo, fallar) => {
    const memoria = process.memoryUsage.rss()
    const inicio = Date.now()
    const vigila = setInterval(() => {
      if (Date.now() - inicio > LIMITES_PDF.espera) cortar(new Error('tarda demasiado en leerse'))
      else if (process.memoryUsage.rss() - memoria > LIMITES_PDF.memoria) cortar(new Error('necesita demasiada memoria'))
    }, 100)
    const acabar = () => {
      clearInterval(vigila)
      h.off('message', recibir).off('error', cortar).off('exit', salir)
      // En reposo, el hilo no impide que el programa termine.
      h.unref()
    }
    const cortar = (error: Error) => {
      acabar()
      hilo = undefined
      // Se espera a que muera, para que el siguiente empiece con la memoria libre.
      void h.terminate().catch(() => {}).then(() => fallar(error))
    }
    const salir = () => cortar(new Error('se cortó la lectura'))
    const recibir = (r: { texto: string } | { error: string }) => {
      acabar()
      if ('texto' in r) listo(r.texto)
      else fallar(new Error(r.error))
    }
    h.on('message', recibir).on('error', cortar).on('exit', salir)
    h.postMessage(datos)
  })
}

if (!isMainThread && workerData === 'leer-pdf') {
  const { extractText, getDocumentProxy } = await import('unpdf')
  parentPort!.on('message', async (datos: Uint8Array) => {
    try {
      const pdf = await getDocumentProxy(new Uint8Array(datos), { verbosity: 0 })
      const { text: texto } = await extractText(pdf, { mergePages: true })
      parentPort!.postMessage({ texto })
      // Ya se contestó: un fallo al soltarlo no puede llegar como respuesta del PDF siguiente.
      await pdf.loadingTask.destroy().catch(() => {})
    } catch (error) {
      parentPort!.postMessage({ error: error instanceof Error ? error.message : String(error) })
    }
  })
}
