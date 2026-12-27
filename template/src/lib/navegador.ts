import path from 'node:path'
import type { StructuredToolInterface } from '@langchain/core/tools'
import { MCPAdapter } from '@langchain/mcp-adapters'
import { tool } from 'langchain'
import { pedirAprobacion, RECHAZADO } from './aprobacion.ts'
import { recortar } from './herramienta.ts'

// Listas cerradas: el servidor ofrece más acciones, como ejecutar código o leer cookies, y aquí no se usan.
const LECTURA = ['browser_navigate', 'browser_navigate_back', 'browser_snapshot', 'browser_wait_for']
const ACCIONES: Record<string, string> = {
  browser_click: 'Pulsar en una página',
  browser_type: 'Escribir en una página',
  browser_fill_form: 'Rellenar un formulario',
  browser_select_option: 'Elegir una opción',
  browser_press_key: 'Pulsar una tecla',
}

let adaptador: MCPAdapter | undefined

export async function cerrarNavegador(): Promise<void> {
  await adaptador?.close()
  adaptador = undefined
}

/** Solo sitios públicos por http o https. No sigue redirecciones: es una barrera básica, no un aislamiento. */
export function direccionPermitida(direccion: string): boolean {
  if (!URL.canParse(direccion)) return false
  const { protocol, hostname, username } = new URL(direccion)
  if (!['http:', 'https:'].includes(protocol) || username) return false
  const h = hostname.replace(/\.$/, '')
  return !(h === 'localhost' || /\.(localhost|local|internal|lan|home)$/.test(h) || h.startsWith('[') || !h.includes('.') ||
    /^(0|10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h))
}

export async function navegador(permiso: 'leer' | 'todo'): Promise<StructuredToolInterface[]> {
  adaptador ??= new MCPAdapter({
    servers: { web: { command: process.execPath, args: [path.resolve(import.meta.dirname, '../../node_modules/@playwright/mcp/cli.js'), '--isolated'] } },
  })
  const todas: StructuredToolInterface[] = await adaptador.listTools()
  const buscar = (nombre: string) => todas.find((t) => t.name === nombre || t.name.endsWith(`__${nombre}`))
  const envolver = (nombre: string, titulo?: string) => {
    const original = buscar(nombre)
    if (!original) throw new Error(`El navegador no ofrece ${nombre}. Revisa la versión de @playwright/mcp.`)
    return tool(async (datos: unknown) => {
      if (nombre === 'browser_navigate' && !direccionPermitida(String((datos as { url?: unknown }).url))) return 'Solo se pueden abrir páginas públicas con http o https.'
      if (titulo && !pedirAprobacion(titulo, JSON.stringify(datos, null, 2))) return RECHAZADO
      const salida: unknown = await original.invoke(datos as never)
      return recortar(typeof salida === 'string' ? salida : JSON.stringify(salida))
    }, { name: nombre, description: original.description, schema: original.schema as never }) as unknown as StructuredToolInterface
  }
  return [...LECTURA.map((n) => envolver(n)), ...(permiso === 'todo' ? Object.entries(ACCIONES).map(([n, t]) => envolver(n, t)) : [])]
}
