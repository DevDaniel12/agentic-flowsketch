import { Background, BaseEdge, ConnectionLineType, ConnectionMode, Controls, EdgeLabelRenderer, Handle, MarkerType, Position, ReactFlow, useReactFlow, type AriaLabelConfig, type Edge, type EdgeProps, type NodeProps } from '@xyflow/react'
import { memo, useMemo, type Dispatch, type DragEvent } from 'react'
import { camposVisibles, LADOS, NOMBRES_TIPO, salidasDe, separarRutas, TIPOS, type Lado, type Nodo, type Tipo } from '../shared/flujo.ts'
import { separarOrigenes } from '../shared/origenes.ts'
import { nodoNuevo, puedeConectar, type Accion, type Editor, type NodoVista } from './estado.ts'
import { Icono } from './iconos.tsx'
import { trazar, type Caja, type Linea } from './lineas.ts'

/** Una línea que resume el nodo: sus opciones y datos cortos o, si no tiene, su texto. */
function detalle(n: Nodo): string {
  if (n.tipo === 'documentos') return separarOrigenes(String(n.config.origen)).join(' · ')
  if (n.tipo === 'rutas') return separarRutas(String(n.config.rutas)).join(' · ')
  const campos = camposVisibles(n)
  const cortos = campos.filter((c) => c.tipo === 'opcion' || c.tipo === 'texto' || c.tipo === 'lista')
    .map((c) => c.opciones?.find(([v]) => v === n.config[c.clave])?.[1] ?? String(n.config[c.clave] ?? '')).filter((t) => t.trim())
  return cortos.length ? cortos.slice(0, 2).join(' · ') : String(n.config[campos.find((c) => c.tipo === 'parrafo')?.clave ?? ''] ?? '')
}

const POSICION: Record<Lado, Position> = { arriba: Position.Top, derecha: Position.Right, abajo: Position.Bottom, izquierda: Position.Left }

const NodoLienzo = memo(function NodoLienzo({ data: n }: NodeProps<NodoVista>) {
  const { entrada, etiqueta } = TIPOS[n.tipo]
  const falta = n.tipo === 'documentos' && !detalle(n)
  return (
    <div className="nodo">
      {/* Todos los puntos son de salida: con ConnectionMode.Loose también reciben, y el sentido es el del arrastre. */}
      {LADOS.map((lado) => <Handle key={lado} id={lado} className="nodrag" type="source" position={POSICION[lado]} isConnectableStart={n.tipo !== 'fin'} isConnectableEnd={entrada} />)}
      <div className="nodo-cabeza">
        <Icono tipo={n.tipo} />
        <div>
          <small>{etiqueta}</small>
          <strong>{n.nombre || 'Sin nombre'}</strong>
        </div>
      </div>
      {falta ? <p className="falta">Falta la carpeta o el enlace</p> : <p>{detalle(n)}</p>}
    </div>
  )
})
const TIPOS_NODO = { nodo: NodoLienzo }

type LineaVista = Edge<Linea & { texto: string; clase: string }, 'linea'>
const LineaLienzo = memo(function LineaLienzo({ data, markerEnd }: EdgeProps<LineaVista>) {
  const { trazo, etiqueta, texto, clase } = data!
  return (
    <>
      <BaseEdge path={trazo} markerEnd={markerEnd} interactionWidth={22} />
      {texto && <EdgeLabelRenderer><div className={`etiqueta ${clase}`} aria-hidden="true" style={{ transform: `translate(-50%, -50%) translate(${etiqueta.x}px, ${etiqueta.y}px)` }}>{texto}</div></EdgeLabelRenderer>}
    </>
  )
})
const TIPOS_LINEA = { linea: LineaLienzo }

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
const BORRAR = ['Delete', 'Backspace']
const VISTA = { maxZoom: 1, padding: '44px' } as const
const ARRASTRE = 'application/x-flowsketch'

export function Lienzo({ editor, enviar, bloqueado }: { editor: Editor; enviar: Dispatch<Accion>; bloqueado: boolean }) {
  const { flujo, seleccion, medidas, arrastre } = editor
  const { screenToFlowPosition } = useReactFlow()
  const nodos = useMemo(() => flujo.nodos.map((n): NodoVista => ({
    id: n.id, type: 'nodo', data: n, position: arrastre[n.id] ?? { x: n.x, y: n.y }, dragging: n.id in arrastre,
    measured: medidas[n.id], selected: seleccion.includes(n.id), ariaLabel: `${TIPOS[n.tipo].etiqueta}: ${n.nombre}`,
  })), [flujo.nodos, seleccion, medidas, arrastre])
  const uniones = useMemo(() => {
    const porId = new Map(flujo.nodos.map((n) => [n.id, n]))
    return flujo.conexiones.map((c) => ({
      ladoDesde: 'derecha' as Lado, ladoHasta: 'izquierda' as Lado, ...c, de: porId.get(c.desde)!.nombre, a: porId.get(c.hasta)!.nombre,
      texto: salidasDe(porId.get(c.desde)!).find(([s]) => s === c.salida)?.[1] ?? '',
    }))
  }, [flujo.nodos, flujo.conexiones])
  const lineas = useMemo(() => trazar(new Map(flujo.nodos.map((n): [string, Caja] => [n.id, { ...(arrastre[n.id] ?? { x: n.x, y: n.y }), ...(medidas[n.id] ?? { width: 200, height: 86 }) }])), uniones), [flujo.nodos, uniones, medidas, arrastre])
  const conexiones = useMemo(() => uniones.map((u): LineaVista => {
    const selected = seleccion.includes(u.id)
    const clase = u.salida === 'si' || u.salida === 'no' ? `salida-${u.salida}` : ''
    const color = `var(--${selected ? 'acento' : clase ? u.salida : 'linea'})`
    return {
      id: u.id, type: 'linea', source: u.desde, sourceHandle: u.ladoDesde, target: u.hasta, targetHandle: u.ladoHasta, selected, className: clase,
      data: { ...lineas.get(u.id)!, texto: u.texto, clase: `${clase}${selected ? ' elegida' : ''}` },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 26, height: 26, markerUnits: 'userSpaceOnUse' },
      ariaLabel: `De ${u.de} a ${u.a}${u.texto && `, salida ${u.texto}`}`,
    }
  }), [uniones, lineas, seleccion])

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
        nodes={nodos} edges={conexiones} nodeTypes={TIPOS_NODO} edgeTypes={TIPOS_LINEA} ariaLabelConfig={TEXTOS}
        onNodesChange={(cambios) => enviar({ tipo: 'nodos', cambios })}
        onEdgesChange={(cambios) => enviar({ tipo: 'conexiones', cambios })}
        onConnect={(conexion) => enviar({ tipo: 'conectar', conexion })} onReconnect={({ id }, conexion) => enviar({ tipo: 'conectar', conexion, id })}
        isValidConnection={(c) => puedeConectar(flujo, c)} connectionRadius={40} reconnectRadius={14}
        connectionMode={ConnectionMode.Loose} connectionLineType={ConnectionLineType.SmoothStep}
        deleteKeyCode={bloqueado ? null : BORRAR} fitView fitViewOptions={VISTA} minZoom={0.2} maxZoom={1.6}
        onDragOver={(ev) => { if (ev.dataTransfer.types.includes(ARRASTRE)) ev.preventDefault() }} onDrop={soltar}
      >
        <Background gap={22} size={1.5} />
        <Controls showInteractive={false} fitViewOptions={VISTA} />
      </ReactFlow>
      {editor.aviso && <div className="aviso-lienzo" role="alert"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l9 16H3zM12 10v4M12 17v.01" /></svg><span>{editor.aviso}</span><button type="button" className="cerrar" aria-label="Cerrar el aviso" onClick={() => enviar({ tipo: 'cerrarAviso' })}>×</button></div>}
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
