import type { Flujo } from '../shared/flujo.ts'
import { TRAZOS } from './iconos.tsx'
import { trazar, type Caja } from './lineas.ts'

const NODO = { width: 64, height: 60 }
const ANCHO = 690
const ALTO = 250

/** La forma de un flujo en pequeño: un cuadro por nodo, con las mismas líneas que el lienzo. Todas van a la misma escala. */
export function Miniatura({ flujo }: { flujo: Flujo }) {
  // `ordenar` deja 270 entre columnas y 150 entre filas. Aquí van más juntas.
  const cajas = new Map(flujo.nodos.map((n): [string, Caja] => [n.id, { x: (n.x / 270) * 122, y: (n.y / 150) * 88, ...NODO }]))
  const lineas = trazar(cajas, flujo.conexiones.map((c) => ({ ladoDesde: 'derecha', ladoHasta: 'izquierda', ...c, texto: '' })))
  const vuelta = flujo.conexiones.some((c) => c.ladoDesde === 'abajo') ? 27 : 0
  const ancho = Math.max(...[...cajas.values()].map((c) => c.x + c.width))
  const alto = Math.max(...[...cajas.values()].map((c) => c.y + c.height)) + vuelta
  return (
    <svg className="miniatura" viewBox={`${(ancho - ANCHO) / 2} ${(alto - ALTO) / 2} ${ANCHO} ${ALTO}`} aria-hidden="true">
      {flujo.conexiones.map((c) => <path key={c.id} className="miniatura-linea" d={lineas.get(c.id)!.trazo} />)}
      {flujo.conexiones.map((c) => {
        const { x, y } = cajas.get(c.hasta)!
        const punta = c.ladoHasta === 'abajo' ? `M${x + NODO.width / 2} ${y + NODO.height}l-9 15h18z` : `M${x} ${y + NODO.height / 2}l-15-9v18z`
        return <path key={c.id} className="miniatura-punta" d={punta} />
      })}
      {flujo.nodos.map((n) => {
        const { x, y } = cajas.get(n.id)!
        return (
          <g key={n.id} className={`tipo-${n.tipo}`} transform={`translate(${x} ${y})`}>
            <rect {...NODO} rx="15" />
            <path d={TRAZOS[n.tipo]} transform="translate(11 9) scale(1.75)" />
          </g>
        )
      })}
    </svg>
  )
}
