import { Background, BaseEdge, ConnectionLineType, ConnectionMode, Controls, EdgeLabelRenderer, Handle, MarkerType, Position, ReactFlow, useNodesInitialized, useReactFlow, useViewportStore, type AriaLabelConfig, type Edge, type EdgeProps, type NodeProps } from '@xyflow/react'
import { createContext, Fragment, memo, useContext, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type Dispatch, type DragEvent } from 'react'
import { camposVisibles, LADOS, NOMBRES_TIPO, salidasDe, separarRutas, TIPOS, type Lado, type Nodo, type Problema, type Tipo } from '../shared/flujo.ts'
import { separarOrigenes } from '../shared/origenes.ts'
import { nodoNuevo, puedeConectar, type Accion, type Editor, type NodoVista } from './estado.ts'
import type { EstadoNodo, Marcha } from './ejecucion.ts'
import { Icono } from './iconos.tsx'
import { trazar, type Caja, type Linea } from './lineas.ts'

/** Una línea que resume el nodo: sus opciones y datos cortos o, si no tiene, su texto. */
function detalle(n: Nodo): string {
  if (n.tipo === 'documentos') return separarOrigenes(String(n.config.origen)).join(' · ')
  if (n.tipo === 'rutas') return separarRutas(String(n.config.rutas)).join(' · ')
  const campos = camposVisibles(n)
  const cortos = campos.filter((c) => c.clave !== 'agente' && (c.tipo === 'opcion' || c.tipo === 'texto' || c.tipo === 'lista'))
    .map((c) => c.opciones?.find(([v]) => v === n.config[c.clave])?.[1] ?? String(n.config[c.clave] ?? '')).filter((t) => t.trim())
  // Las aclaraciones entre paréntesis solo caben en el panel.
  return cortos.length ? cortos.slice(0, 2).map((t, i) => (campos[i]?.opciones ? t.replace(/ \(.*\)$/, '') : t)).join(' · ') : String(n.config[campos.find((c) => c.tipo === 'parrafo')?.clave ?? ''] ?? '')
}

const POSICION: Record<Lado, Position> = { arriba: Position.Top, derecha: Position.Right, abajo: Position.Bottom, izquierda: Position.Left }

const EjecutarInicio = createContext<{ alEjecutar: () => void; bloqueado: boolean }>({ alEjecutar: () => {}, bloqueado: false })

const NodoLienzo = memo(function NodoLienzo({ data: n }: NodeProps<NodoVista>) {
  const { entrada, etiqueta } = TIPOS[n.tipo]
  const falta = n.tipo === 'documentos' && !detalle(n)
  const { alEjecutar, bloqueado } = useContext(EjecutarInicio)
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
      {n.tipo === 'inicio' ? <button type="button" className="principal nodrag" disabled={bloqueado} onClick={(ev) => { ev.stopPropagation(); alEjecutar() }}>Ejecutar</button> : falta ? <p className="falta">Falta la carpeta o el enlace</p> : <p>{detalle(n)}</p>}
      <div className="nodo-lejos" aria-hidden="true">
        <Icono tipo={n.tipo} />
        <div><strong>{n.nombre || 'Sin nombre'}</strong>{falta && <span className="falta">Falta carpeta</span>}{n.tipo === 'fin' && <span className="tipo-salida">{detalle(n)}</span>}</div>
      </div>
    </div>
  )
})
const NOMBRE_ESTADO: Record<EstadoNodo, string> = { trabaja: 'Trabajando', espera: 'Espera tu decisión', falla: 'Falló', hecho: 'Terminado' }
const TIPOS_NODO = { nodo: NodoLienzo }

type LineaVista = Edge<Linea & { texto: string; clase: string; pasa: boolean }, 'linea'>
const LineaLienzo = memo(function LineaLienzo({ data, markerEnd }: EdgeProps<LineaVista>) {
  const { trazo, etiqueta, texto, clase, pasa } = data!
  return (
    <>
      <BaseEdge path={trazo} markerEnd={markerEnd} interactionWidth={22} />
      {pasa && <circle className="viajero" r="6"><animateMotion dur="1.1s" repeatCount="indefinite" path={trazo} /></circle>}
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
const MARGEN = 44
const VISTA = { maxZoom: 1, padding: `${MARGEN}px` } as const
/** Al abrir un flujo no se aleja más: por debajo, los nombres no se leen. */
const VISTA_INICIAL = { ...VISTA, minZoom: 0.5 } as const
/** Por debajo de esta escala, cada nodo muestra solo su icono y su nombre, más grandes. */
const LEJOS = 0.85
const ARRASTRE = 'application/x-flowsketch'

export function Lienzo({ editor, enviar, bloqueado, problemas, marcha, alEjecutar }: { editor: Editor; enviar: Dispatch<Accion>; bloqueado: boolean; problemas: Problema[]; marcha?: Marcha; alEjecutar: () => void }) {
  const { flujo, seleccion, medidas, arrastre, mirar } = editor
  const { screenToFlowPosition, getViewport, setViewport, setCenter, fitView } = useReactFlow()
  // A saltos, para no volver a dibujar con cada movimiento de la rueda.
  const escala = useViewportStore((s) => (s.transform[2] < LEJOS ? Math.max(0.2, Math.round(s.transform[2] * 20) / 20) : 1))
  const listo = useNodesInitialized()
  useEffect(() => {
    // Un flujo que no cabe queda centrado y con el principio fuera. Se empieza por el principio.
    if (!listo) return
    const { x, y, zoom } = getViewport()
    const inicio = (eje: 'x' | 'y') => MARGEN - Math.min(...flujo.nodos.map((n) => n[eje])) * zoom
    if (inicio('x') > x + 1 || inicio('y') > y + 1) void setViewport({ x: Math.max(x, inicio('x')), y: Math.max(y, inicio('y')), zoom })
    // Solo al abrir: después manda quien mueve el lienzo.
  }, [listo])
  useEffect(() => {
    const n = mirar && flujo.nodos.find((x) => x.id === mirar.id)
    if (!n) return
    const { width, height } = medidas[n.id] ?? { width: 200, height: 86 }
    void setCenter(n.x + width / 2, n.y + height / 2, { zoom: Math.max(getViewport().zoom, LEJOS) })
    document.querySelector<HTMLElement>(`.react-flow__node[data-id="${n.id}"]`)?.focus({ preventScroll: true })
    // Solo cuando se pide: si el nodo se mueve después, la vista no lo sigue.
  }, [mirar])
  // Al ejecutar, el lienzo se encoge: se encuadra para ver el flujo entero.
  const ejecutando = !!marcha
  const marco = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!ejecutando) return
    let espera: ReturnType<typeof setTimeout>
    const encuadrar = () => { clearTimeout(espera); espera = setTimeout(() => void fitView({ ...VISTA, duration: 250 }), 80) }
    const vigia = new ResizeObserver(encuadrar)
    vigia.observe(marco.current!)
    return () => { vigia.disconnect(); encuadrar() }
  }, [ejecutando])
  // Los círculos solo se ven donde hay una línea.
  const puntos = useMemo(() => {
    const m = new Map<string, Set<Lado>>()
    const poner = (id: string, l: Lado) => { if (!m.has(id)) m.set(id, new Set()); m.get(id)!.add(l) }
    for (const c of flujo.conexiones) { poner(c.desde, c.ladoDesde ?? 'derecha'); poner(c.hasta, c.ladoHasta ?? 'izquierda') }
    return m
  }, [flujo.conexiones])
  const incompletos = useMemo(() => new Set(problemas.map((p) => p.nodo)), [problemas])
  const nodos = useMemo(() => flujo.nodos.map((n): NodoVista => ({
    className: [...(incompletos.has(n.id) ? ['incompleto'] : []), ...[...puntos.get(n.id) ?? []].map((l) => `con-${l}`), ...(marcha?.nodos[n.id] ? [`en-${marcha.nodos[n.id]}`] : [])].join(' '),
    id: n.id, type: 'nodo', data: n, position: arrastre[n.id] ?? { x: n.x, y: n.y }, dragging: n.id in arrastre,
    measured: medidas[n.id], selected: seleccion.includes(n.id), ariaLabel: `${TIPOS[n.tipo].etiqueta}: ${n.nombre}${incompletos.has(n.id) ? '. Le falta algo' : ''}${marcha?.nodos[n.id] ? `. ${NOMBRE_ESTADO[marcha.nodos[n.id]!]}` : ''}`,
  })), [flujo.nodos, seleccion, medidas, arrastre, incompletos, puntos, marcha?.nodos])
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
    const paso = marcha?.lineas[u.id]
    const color = `var(--${selected || paso ? 'acento' : clase ? u.salida : 'linea'})`
    return {
      id: u.id, type: 'linea', source: u.desde, sourceHandle: u.ladoDesde, target: u.hasta, targetHandle: u.ladoHasta, selected, className: `${clase}${paso ? ` ${paso}` : ''}`,
      data: { ...lineas.get(u.id)!, texto: u.texto, pasa: paso === 'pasa', clase: `${clase}${selected ? ' elegida' : ''}` },
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 26, height: 26, markerUnits: 'userSpaceOnUse' },
      ariaLabel: `De ${u.de} a ${u.a}${u.texto && `, salida ${u.texto}`}`,
    }
  }), [uniones, lineas, seleccion, marcha?.lineas])

  const soltar = (ev: DragEvent) => {
    const tipo = ev.dataTransfer.getData(ARRASTRE) as Tipo
    if (!NOMBRES_TIPO.includes(tipo)) return
    ev.preventDefault()
    const p = screenToFlowPosition({ x: ev.clientX, y: ev.clientY })
    const n = nodoNuevo(flujo, tipo, { x: p.x - 100, y: p.y - 40 })
    enviar({ tipo: 'cambiar', cambio: (f) => ({ ...f, nodos: [...f.nodos, n] }), seleccion: [n.id] })
  }

  return (
    <EjecutarInicio.Provider value={{ alEjecutar, bloqueado }}>
    <main ref={marco} className={`lienzo${escala < 1 ? ' lejos' : ''}`} style={{ '--letra': `${Math.min(23, 14 / escala)}px` } as CSSProperties} aria-label="Lienzo del flujo">
      <ReactFlow
        nodes={nodos} edges={conexiones} nodeTypes={TIPOS_NODO} edgeTypes={TIPOS_LINEA} ariaLabelConfig={TEXTOS}
        onNodesChange={(cambios) => enviar({ tipo: 'nodos', cambios })}
        onEdgesChange={(cambios) => enviar({ tipo: 'conexiones', cambios })}
        onConnect={(conexion) => enviar({ tipo: 'conectar', conexion })} onReconnect={({ id }, conexion) => enviar({ tipo: 'conectar', conexion, id })}
        isValidConnection={(c) => puedeConectar(flujo, c)} connectionRadius={40} reconnectRadius={14}
        connectionMode={ConnectionMode.Loose} connectionLineType={ConnectionLineType.SmoothStep}
        deleteKeyCode={bloqueado ? null : BORRAR} fitView fitViewOptions={VISTA_INICIAL} minZoom={0.2} maxZoom={1.6}
        onDragOver={(ev) => { if (ev.dataTransfer.types.includes(ARRASTRE)) ev.preventDefault() }} onDrop={soltar}
      >
        <Background gap={22} size={1.5} />
        <Controls showInteractive={false} fitViewOptions={VISTA} />
      </ReactFlow>
      {editor.aviso && <div className="aviso-lienzo" role="alert"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4l9 16H3zM12 10v4M12 17v.01" /></svg><span>{editor.aviso}</span><button type="button" className="cerrar" aria-label="Cerrar el aviso" onClick={() => enviar({ tipo: 'cerrarAviso' })}>×</button></div>}
    </main>
    </EjecutarInicio.Provider>
  )
}

const GRUPOS = ['Empezar y terminar', 'Trabajar', 'Decidir', 'Repartir y juntar'] as const
const GRUPO: Record<Tipo, (typeof GRUPOS)[number]> = {
  inicio: 'Empezar y terminar', fin: 'Empezar y terminar',
  prompt: 'Trabajar', modelo: 'Trabajar', documentos: 'Trabajar', herramienta: 'Trabajar',
  condicion: 'Decidir', rutas: 'Decidir', evaluador: 'Decidir', aprobacion: 'Decidir',
  orquestador: 'Repartir y juntar', unir: 'Repartir y juntar',
}

export function Paleta({ editor: { flujo }, enviar }: { editor: Editor; enviar: Dispatch<Accion> }) {
  const id = useId()
  const { screenToFlowPosition } = useReactFlow()
  const [mirado, setMirado] = useState<Tipo>()
  const hayInicio = flujo.nodos.some((n) => n.tipo === 'inicio')
  const explicar = (tipo: Tipo) => (tipo === 'inicio' && hayInicio ? 'El flujo ya tiene un Inicio, y solo puede haber uno.' : `${TIPOS[tipo].resumen}.`)
  const agregar = (tipo: Tipo) => {
    const r = document.querySelector('.lienzo')!.getBoundingClientRect()
    const p = screenToFlowPosition({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
    const n = nodoNuevo(flujo, tipo, { x: p.x - 100, y: p.y - 40 })
    enviar({ tipo: 'cambiar', cambio: (f) => ({ ...f, nodos: [...f.nodos, n] }), seleccion: [n.id] })
  }
  return (
    <nav className="paleta" aria-label="Añadir nodos">
      <h2>Añadir</h2>
      {GRUPOS.map((grupo, i) => (
        <div key={grupo} className="grupo" role="group" aria-labelledby={`${id}-${i}`}>
          <h3 id={`${id}-${i}`}>{grupo}</h3>
          {NOMBRES_TIPO.filter((tipo) => GRUPO[tipo] === grupo).map((tipo) => {
            const sobra = tipo === 'inicio' && hayInicio
            return (
              <Fragment key={tipo}>
                {/* `aria-disabled` y no `disabled`: así se puede llegar a él y leer por qué no se puede usar. */}
                <button type="button" aria-disabled={sobra} draggable={!sobra} aria-label={TIPOS[tipo].etiqueta} aria-describedby={`${id}-${tipo}`}
                  onMouseEnter={() => setMirado(tipo)} onMouseLeave={() => setMirado(undefined)} onFocus={() => setMirado(tipo)} onBlur={() => setMirado(undefined)}
                  onClick={() => { if (!sobra) agregar(tipo) }} onDragStart={(ev) => { ev.dataTransfer.setData(ARRASTRE, tipo); ev.dataTransfer.effectAllowed = 'move' }}>
                  <Icono tipo={tipo} />
                  <strong>{TIPOS[tipo].etiqueta}</strong>
                </button>
                <span id={`${id}-${tipo}`} hidden>{explicar(tipo)}</span>
              </Fragment>
            )
          })}
        </div>
      ))}
      <p className={`explica${mirado ? '' : ' en-espera'}`} aria-hidden="true">{mirado ? <><strong>{TIPOS[mirado].etiqueta}.</strong> {explicar(mirado)}</> : 'Pulsa uno para añadirlo o arrástralo al lienzo.'}</p>
    </nav>
  )
}
