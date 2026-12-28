// Los ejemplos con la API de Anthropic en todos sus nodos: su red se puede simular. Claude Code se prueba aparte.
import * as originales from '../shared/ejemplos.ts'
import { configInicial as inicial, type Tipo } from '../shared/flujo.ts'
import { usarProveedor } from '../web/estado.ts'

export const EJEMPLOS = originales.EJEMPLOS.map((e) => ({ ...e, crear: () => usarProveedor(e.crear(), 'anthropic') }))
export const configInicial = (tipo: Tipo) => { const c = inicial(tipo); return 'proveedor' in c ? { ...c, proveedor: 'anthropic' } : c }
