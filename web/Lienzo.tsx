import { Background, Controls, Handle, MarkerType, Position, ReactFlow, useReactFlow, type AriaLabelConfig, type Edge, type NodeProps } from '@xyflow/react'
import { memo, useMemo, type Dispatch, type DragEvent } from 'react'
import { camposVisibles, NOMBRES_TIPO, salidasDe, TIPOS, type Nodo, type Tipo } from '../shared/flujo.ts'
import { conectar, nodoNuevo, puedeConectar, type Accion, type Editor, type NodoVista } from './estado.ts'
import { Icono } from './iconos.tsx'

/** Una línea que resume el nodo: sus opciones y datos cortos o, si no tiene, su texto. */
function detalle(n: Nodo): string {
  const campos = camposVisibles(n)
  const cortos = campos.filter((c) => c.tipo === 'opcion' || c.tipo === 'texto' || c.tipo === 'lista')
    .map((c) => c.opciones?.find(([v]) => v === n.config[c.clave])?.[1] ?? String(n.config[c.clave] ?? '')).filter((t) => t.trim())
  return cortos.length ? cortos.slice(0, 2).join(' · ') : String(n.config[campos.find((c) => c.tipo === 'parrafo')?.clave ?? ''] ?? '')
}

const NodoLienzo = memo(function NodoLienzo({ data: n }: NodeProps<NodoVista>) {
  const { entrada, etiqueta } = TIPOS[n.tipo]
  return (
    <div className="nodo">
      {entrada && <Handle type="target" position={Position.Left} />}
      <div className="nodo-cabeza">
        <Icono tipo={n.tipo} />
        <div>
          <small>{etiqueta}</small>
          <strong>{n.nombre || 'Sin nombre'}</strong>
        </div>
      </div>
      <p>{detalle(n)}</p>
      {salidasDe(n).map(([salida, texto]) => texto
        ? <div key={salida} className={`salida salida-${salida}`}>{texto}<Handle id={salida} type="source" position={Position.Right} /></div>
        : <Handle key={salida} id={salida} type="source" position={Position.Right} />)}
    </div>
  )
})
const TIPOS_NODO = { nodo: NodoLienzo }

const DIRECCIONES: Record<string, string> = { up: 'arriba', down: 'abajo', left: 'la izquierda', right: 'la derecha' }
const TEXTOS: Partial<AriaLabelConfig> = {
  'node.a11yDescription.default': 'Pulsa Intro para elegir el nodo. Muévelo con las flechas y bórralo con Suprimir.',
  'node.a11yDescription.keyboardDisabled': 'Pulsa Intro para elegir el nodo. Bórralo con Suprimir.',
  'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }) => `Nodo movido hacia ${DIRECCIONES[direction] ?? direction}. Posición ${x}, ${y}.`,
  'edge.a11yDescription.default': 'Pulsa Intro para elegir la conexión. Bórrala con Suprimir.',
  'controls.ariaLabel': 'Controles de la vista',
  'controls.zoomIn.ariaLabel': 'Acercar',
  'controls.zoomOut.ariaLabel': 'Alejar',
  'controls.fitView.ariaLabel': 'Ver todo el flujo',
  'handle.ariaLabel': 'Punto de conexión',
}
const VISTA = { maxZoom: 1, padding: '24px' } as const
const BORRAR = ['Delete', 'Backspace']
const ARRASTRE = 'application/x-flowsketch'

export function Lienzo({ editor, enviar, bloqueado }: { editor: Editor; enviar: Dispatch<Accion>; bloqueado: boolean }) {
  const { flujo, seleccion, medidas, arrastre } = editor
  const { screenToFlowPosition } = useReactFlow()
  const nodos = useMemo(() => flujo.nodos.map((n): NodoVista => ({
    id: n.id, type: 'nodo', data: n, position: arrastre[n.id] ?? { x: n.x, y: n.y }, dragging: n.id in arrastre,
    measured: medidas[n.id], selected: seleccion.includes(n.id), ariaLabel: `${TIPOS[n.tipo].etiqueta}: ${n.nombre}`,
  })), [flujo.nodos, seleccion, medidas, arrastre])
  const conexiones = useMemo(() => {
    const nombre = (id: string) => flujo.nodos.find((n) => n.id === id)?.nombre
    return flujo.conexiones.map((c): Edge => {
      const selected = seleccion.includes(c.id)
      const color = `var(--${selected ? 'acento' : c.salida === 'si' || c.salida === 'no' ? c.salida : 'linea'})`
      return {
        id: c.id, source: c.desde, sourceHandle: c.salida, target: c.hasta, selected, className: `salida-${c.salida}`,
        markerEnd: { type: MarkerType.ArrowClosed, color, width: 26, height: 26, markerUnits: 'userSpaceOnUse' }, ariaLabel: `De ${nombre(c.desde)} a ${nombre(c.hasta)}`,
      }
    })
  }, [flujo, seleccion])

  const soltar = (ev: DragEvent) => {
    const tipo = ev.dataTransfer.getData(ARRASTRE) as Tipo
    if (!NOMBRES_TIPO.includes(tipo)) return
    ev.preventDefault()
    const p = screenToFlowPosition({ x: ev.clientX, y: ev.clientY })
    const n = nodoNuevo(flujo, tipo, { x: p.x - 100, y: p.y - 40 })
    enviar({ tipo: 'cambiar', cambio: (f) => ({ ...f, nodos: [...f.nodos, n] }), seleccion: [n.id] })
  }

  return (
    <main className="lienzo" aria-label="Lienzo del flujo">
      <ReactFlow
        nodes={nodos} edges={conexiones} nodeTypes={TIPOS_NODO} ariaLabelConfig={TEXTOS}
        onNodesChange={(cambios) => enviar({ tipo: 'nodos', cambios })}
        onEdgesChange={(cambios) => enviar({ tipo: 'conexiones', cambios })}
        onConnect={(c) => enviar({ tipo: 'cambiar', cambio: (f) => conectar(f, c) })}
        isValidConnection={(c) => puedeConectar(flujo, c)} connectionRadius={40}
        deleteKeyCode={bloqueado ? null : BORRAR} fitView fitViewOptions={VISTA} minZoom={0.2} maxZoom={1.6}
        onDragOver={(ev) => { if (ev.dataTransfer.types.includes(ARRASTRE)) ev.preventDefault() }} onDrop={soltar}
      >
        <Background gap={22} size={1.5} />
        <Controls showInteractive={false} fitViewOptions={VISTA} />
      </ReactFlow>
    </main>
  )
}

export function Paleta({ editor: { flujo }, enviar }: { editor: Editor; enviar: Dispatch<Accion> }) {
  const { screenToFlowPosition } = useReactFlow()
  const agregar = (tipo: Tipo) => {
    const r = document.querySelector('.lienzo')!.getBoundingClientRect()
    const p = screenToFlowPosition({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
    const n = nodoNuevo(flujo, tipo, { x: p.x - 100, y: p.y - 40 })
    enviar({ tipo: 'cambiar', cambio: (f) => ({ ...f, nodos: [...f.nodos, n] }), seleccion: [n.id] })
  }
  return (
    <nav className="paleta" aria-label="Añadir nodos">
      <h2>Añadir</h2>
      {NOMBRES_TIPO.map((tipo) => {
        const sobra = tipo === 'inicio' && flujo.nodos.some((n) => n.tipo === 'inicio')
        const { etiqueta, resumen } = TIPOS[tipo]
        return (
          <button key={tipo} type="button" disabled={sobra} draggable={!sobra} title={sobra ? 'El flujo ya tiene un Inicio' : resumen} aria-label={etiqueta}
            onClick={() => agregar(tipo)} onDragStart={(ev) => { ev.dataTransfer.setData(ARRASTRE, tipo); ev.dataTransfer.effectAllowed = 'move' }}>
            <Icono tipo={tipo} />
            <span><strong>{etiqueta}</strong><small>{resumen}</small></span>
          </button>
        )
      })}
    </nav>
  )
}
