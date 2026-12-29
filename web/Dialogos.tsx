import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { EJEMPLOS, vacio } from '../shared/ejemplos.ts'
import { type Flujo, type Problema } from '../shared/flujo.ts'
import { abrirFlujo, dibujarFlujo, listarFlujos, mensajeDe, type Guardado } from './api.ts'
import type { EleccionModelo } from './Panel.tsx'
import { Icono } from './iconos.tsx'
import { Miniatura } from './Miniatura.tsx'
import { ListaProblemas } from './Panel.tsx'

/** Si se cierra un diálogo mientras espera, lo que llegue después ya no debe cambiar el editor. */
function useAbierto() {
  const abierto = useRef(true)
  useEffect(() => { abierto.current = true; return () => { abierto.current = false } }, [])
  return abierto
}

function Dialogo({ titulo, cerrar, ancho, children }: { titulo: string; cerrar: () => void; ancho?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  const vivo = useRef(true)
  const cabeza = useRef<HTMLHeadingElement>(null)
  const leido = useRef(titulo)
  useLayoutEffect(() => {
    const d = ref.current!
    vivo.current = true
    d.showModal()
    return () => { vivo.current = false; d.close() }
  }, [])
  // El mismo diálogo cambia de paso: el foco va al título nuevo para que se lea.
  useEffect(() => { if (leido.current !== titulo) { leido.current = titulo; cabeza.current?.focus() } }, [titulo])
  return (
    <dialog ref={ref} className={ancho ? 'ancho' : undefined} aria-labelledby="titulo-dialogo" onClose={() => { if (vivo.current) cerrar() }}>
      <header><h2 id="titulo-dialogo" ref={cabeza} tabIndex={-1}>{titulo}</h2><button type="button" className="cerrar" aria-label="Cerrar" onClick={cerrar}>×</button></header>
      {children}
    </dialog>
  )
}

/** Los seis diseños, por el título de su ejemplo. Los demás ejemplos van aparte. */
const FORMAS: Record<string, string> = {
  'Analizar, redactar y revisar un texto': 'Encadenamiento: un paso detrás de otro.',
  'Ver una idea desde tres puntos de vista a la vez': 'Paralelización: varios pasos a la vez.',
  'Responder cada mensaje según su tipo': 'Enrutamiento: un camino para cada caso.',
  'Dividir un trabajo entre varios y juntar los resultados': 'Orquestador: reparte tareas y las junta.',
  'Escribir y corregir hasta que quede bien': 'Evaluador: repite hasta cumplir lo pedido.',
  'Asistente que consulta tu correo cuando lo necesita': 'Agente: decide si necesita una herramienta.',
}
const MUESTRAS = EJEMPLOS.map((e) => ({ ...e, forma: FORMAS[e.titulo], flujo: e.crear() }))

export function DialogoAbrir({ ia, elegir, describir, abrirCarpeta, cerrar }: { ia: string | null | undefined | false; elegir: (f: Flujo, enDisco: boolean) => void; describir: () => void; abrirCarpeta: () => Promise<void>; cerrar: () => void }) {
  const [guardados, setGuardados] = useState<Guardado[]>()
  const [abriendo, setAbriendo] = useState(false)
  const abierto = useAbierto()
  const [error, setError] = useState('')
  useEffect(() => { listarFlujos().then(setGuardados, (e) => setError(mensajeDe(e))) }, [])
  const abrir = async (archivo: string) => {
    setError('')
    setAbriendo(true)
    try { const f = await abrirFlujo(archivo); if (abierto.current) elegir(f, true) } catch (e) { setError(mensajeDe(e)); setAbriendo(false) }
  }
  return (
    <Dialogo titulo="¿Con qué flujo quieres trabajar?" cerrar={cerrar} ancho>
      {error && <p className="aviso-error" role="alert">{error}</p>}
      <div className="comienzos">
        <button type="button" disabled={abriendo || !ia} onClick={describir}>
          <span className="fila"><Icono tipo="modelo" /></span>
          <span><strong>Descríbelo con tus palabras</strong><small>{ia ? 'La IA dibuja el flujo y tú lo ajustas.' : ia === undefined ? 'Comprobando si hay una IA conectada…' : 'Necesita una IA conectada.'}</small></span>
        </button>
        <button type="button" disabled={abriendo} onClick={() => elegir(vacio(), false)}>
          <span className="fila"><Icono tipo="inicio" /><Icono tipo="fin" /></span>
          <span><strong>Flujo en blanco</strong><small>Solo Inicio y Fin. Lo demás lo añades tú.</small></span>
        </button>
        <button type="button" disabled={abriendo} onClick={() => { setError(''); setAbriendo(true); void abrirCarpeta().catch((e) => setError(mensajeDe(e))).finally(() => { if (abierto.current) setAbriendo(false) }) }}>
          <span className="fila"><Icono tipo="documentos" /></span>
          <span><strong>Abrir una carpeta</strong><small>Carga el flujo y su resultado desde donde los guardaste.</small></span>
        </button>
      </div>
      <h3>Empieza con una de estas seis formas</h3>
      <div className="tarjetas">
        {MUESTRAS.filter((m) => m.forma).map(({ titulo, crear, forma, flujo }) => (
          <button key={titulo} type="button" disabled={abriendo} onClick={() => elegir(crear(), false)}><Miniatura flujo={flujo} /><span><strong>{titulo}</strong><small>{forma}</small></span></button>
        ))}
      </div>
      <h3>O con un ejemplo que usa documentos, correo o páginas web</h3>
      <div className="tarjetas">
        {MUESTRAS.filter((m) => !m.forma).map(({ titulo, crear, flujo }) => (
          <button key={titulo} type="button" disabled={abriendo} onClick={() => elegir(crear(), false)}><span className="fila">{[...new Set(flujo.nodos.map((n) => n.tipo))].map((t) => <Icono key={t} tipo={t} />)}</span><strong>{titulo}</strong></button>
        ))}
      </div>
      <h3>Tus flujos guardados</h3>
      {guardados?.length ? <ul className="guardados">{guardados.map((g) => <li key={g.archivo}><button type="button" disabled={abriendo} onClick={() => void abrir(g.archivo)}>{g.nombre.trim() || g.archivo}</button></li>)}</ul>
        : <p className="tenue">{guardados ? 'Todavía no has guardado ninguno.' : error ? 'No se pudo cargar la lista.' : 'Cargando…'}</p>}
    </Dialogo>
  )
}

export function DialogoDescartar({ nombre, guardar, avisar, seguir, cerrar }: { nombre: string; guardar: () => Promise<void>; avisar: (e: unknown) => void; seguir: () => void; cerrar: () => void }) {
  const [error, setError] = useState('')
  const [guardando, setGuardando] = useState(false)
  const abierto = useAbierto()
  const guardarYSeguir = async () => {
    setGuardando(true)
    try { await guardar(); if (abierto.current) seguir() } catch (e) { if (!abierto.current) return avisar(e); setError(mensajeDe(e)); setGuardando(false) }
  }
  return (
    <Dialogo titulo="Tienes cambios sin guardar" cerrar={cerrar}>
      <p>Si abres otro flujo ahora, perderás los cambios de «{nombre || 'este flujo'}».</p>
      {error && <p className="aviso-error" role="alert">{error}</p>}
      <div className="acciones">
        <button type="button" onClick={cerrar}>Seguir editando</button>
        <button type="button" className="peligro" disabled={guardando} onClick={seguir}>Descartar cambios</button>
        <button type="button" className="principal" disabled={guardando} onClick={() => void guardarYSeguir()}>Guardar y abrir</button>
      </div>
    </Dialogo>
  )
}

/** Mientras la IA dibuja, el diálogo impide editar: su respuesta reemplaza el dibujo entero. */
export function DialogoDibujar({ flujo, eleccion, alDibujar, cerrar }: { flujo: Flujo; eleccion: EleccionModelo; alDibujar: (nuevo: Flujo, explicacion: string, peticion: string) => void; cerrar: () => void }) {
  const [peticion, setPeticion] = useState('')
  const [error, setError] = useState('')
  const [segundos, setSegundos] = useState<number>()
  const corte = useRef<AbortController>(undefined)
  const cuadro = useRef<HTMLTextAreaElement>(null)
  // Al abrirse, el diálogo lleva el foco a su primer botón: aquí se pasa al cuadro.
  useEffect(() => { cuadro.current?.focus(); return () => corte.current?.abort() }, [])
  const dibujar = async () => {
    if (!peticion.trim() || segundos !== undefined) return
    const { signal } = corte.current = new AbortController()
    const inicio = Date.now()
    setError('')
    setSegundos(0)
    const reloj = setInterval(() => setSegundos(Math.round((Date.now() - inicio) / 1000)), 1000)
    try {
      const modelo = eleccion.proveedor === 'cursor' ? eleccion.modeloCursor : eleccion.proveedor === 'antigravity' ? eleccion.modeloAgy : eleccion.proveedor === 'claude-code' ? eleccion.modeloClaude : eleccion.modelo
      const r = await dibujarFlujo(flujo, peticion, signal, { proveedor: eleccion.proveedor, modelo })
      if (!signal.aborted) alDibujar(r.flujo, r.explicacion, peticion.trim())
    } catch (e) {
      if (!signal.aborted) setError(mensajeDe(e))
    } finally {
      clearInterval(reloj)
      setSegundos(undefined)
    }
  }
  const esperando = segundos !== undefined
  return (
    <Dialogo titulo="Dibujar con IA" cerrar={cerrar}>
      <form onSubmit={(ev) => { ev.preventDefault(); void dibujar() }}>
        <div className="campo">
          <label htmlFor="peticion">Qué quieres que haga el flujo, o qué quieres cambiar</label>
          <textarea id="peticion" rows={5} maxLength={10_000} ref={cuadro} readOnly={esperando} value={peticion} aria-describedby="peticion-ayuda" onChange={(ev) => setPeticion(ev.target.value)}
            placeholder="Por ejemplo: resume lo que escribo y pídeme permiso antes de enviarlo por Gmail"
            onKeyDown={(ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); void dibujar() } }} />
          <small id="peticion-ayuda">La IA recibe tu petición y el flujo actual, con todos sus textos. Podrás deshacer el cambio.</small>
        </div>
        {error && <p className="aviso-error" role="alert">{error}</p>}
        {esperando && <><p role="status">La IA está dibujando. Puede tardar un par de minutos.</p><progress aria-label="Dibujando" /><p className="tenue">{segundos} s</p></>}
        <div className="acciones">
          <button type="button" onClick={esperando ? () => corte.current?.abort() : cerrar}>{esperando ? 'Detener' : 'Cancelar'}</button>
          <button type="submit" className="principal" disabled={esperando || !peticion.trim()}>Dibujar</button>
        </div>
      </form>
    </Dialogo>
  )
}

export function DialogoFalta({ problemas, ir, cerrar }: { problemas: Problema[]; ir: (id: string) => void; cerrar: () => void }) {
  return (
    <Dialogo titulo="Todavía falta algo" cerrar={cerrar}>
      <p>El flujo se puede ejecutar cuando está completo. Pulsa un punto para ir a su nodo.</p>
      <ListaProblemas problemas={problemas} ir={ir} />
      <div className="acciones"><button type="button" className="principal" onClick={cerrar}>Volver al flujo</button></div>
    </Dialogo>
  )
}
