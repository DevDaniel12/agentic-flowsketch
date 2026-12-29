// Guarda en disco lo que LangGraph recuerda de la ejecución, para poder seguir si el nodo, el servidor o el programa se detienen.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { MemorySaver } from '@langchain/langgraph'

const RAIZ = path.resolve(import.meta.dirname, '../..')
const CARPETA = path.join(RAIZ, '.ejecucion')
const ARCHIVO = path.join(CARPETA, 'memoria.json')

const aTexto = (u: Uint8Array) => Buffer.from(u).toString('base64')
const aBytes = (t: string) => new Uint8Array(Buffer.from(t, 'base64'))

type Guardado = {
  storage: Record<string, Record<string, Record<string, [string, string, string | undefined]>>>
  writes: Record<string, Record<string, [string, string, string, string?]>>
}

/** Como MemorySaver, pero el estado queda en `.ejecucion/memoria.json` del proyecto. */
export class DiscoSaver extends MemorySaver {
  constructor() {
    super()
    this.cargar()
  }

  private cargar(): void {
    try {
      const dato = JSON.parse(readFileSync(ARCHIVO, 'utf8')) as Guardado
      for (const [hilo, espacios] of Object.entries(dato.storage ?? {})) {
        this.storage[hilo] = Object.create(null)
        for (const [ns, puntos] of Object.entries(espacios)) {
          this.storage[hilo]![ns] = Object.create(null)
          for (const [id, [checkpoint, metadata, padre]] of Object.entries(puntos)) {
            this.storage[hilo]![ns]![id] = [aBytes(checkpoint), aBytes(metadata), padre]
          }
        }
      }
      for (const [clave, writes] of Object.entries(dato.writes ?? {})) {
        this.writes[clave] = Object.create(null)
        for (const [id, [taskId, canal, valor, ruta]] of Object.entries(writes)) {
          this.writes[clave]![id] = [taskId, canal, aBytes(valor), ruta]
        }
      }
    } catch { /* Sin archivo, o dañado: se empieza sin memoria. */ }
  }

  private guardar(): void {
    const storage: Guardado['storage'] = {}
    for (const [hilo, espacios] of Object.entries(this.storage)) {
      storage[hilo] = {}
      for (const [ns, puntos] of Object.entries(espacios ?? {})) {
        storage[hilo]![ns] = {}
        for (const [id, [checkpoint, metadata, padre]] of Object.entries(puntos ?? {})) {
          storage[hilo]![ns]![id] = [aTexto(checkpoint), aTexto(metadata), padre]
        }
      }
    }
    const writes: Guardado['writes'] = {}
    for (const [clave, grupo] of Object.entries(this.writes)) {
      writes[clave] = {}
      for (const [id, [taskId, canal, valor, ruta]] of Object.entries(grupo ?? {})) {
        writes[clave]![id] = [taskId, canal, aTexto(valor), ruta]
      }
    }
    mkdirSync(CARPETA, { recursive: true })
    writeFileSync(ARCHIVO, `${JSON.stringify({ storage, writes })}\n`)
  }

  override async put(...args: Parameters<MemorySaver['put']>): Promise<Awaited<ReturnType<MemorySaver['put']>>> {
    const r = await super.put(...args)
    this.guardar()
    return r
  }

  override async putWrites(...args: Parameters<MemorySaver['putWrites']>): Promise<void> {
    await super.putWrites(...args)
    this.guardar()
  }

  override async deleteThread(threadId: string): Promise<void> {
    await super.deleteThread(threadId)
    this.guardar()
  }
}
