import { ReactFlowProvider } from '@xyflow/react'
import { useDeferredValue, useEffect, useEffectEvent, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { vacio } from '../shared/ejemplos.ts'
import type { Flujo, Problema } from '../shared/flujo.ts'
import { guardarFlujo, mensajeDe, pedirEstado } from './api.ts'
import { DialogoAbrir, DialogoCodigo, DialogoDescartar, DialogoDibujar, DialogoFalta } from './Dialogos.tsx'
import { abrir, hayCambios, problemasDe, reducir } from './estado.ts'
import { Lienzo, Paleta } from './Lienzo.tsx'
import { Panel } from './Panel.tsx'

type Dialogo = { tipo: 'abrir' } | { tipo: 'descartar'; seguir: () => void } | { tipo: 'codigo'; flujo: Flujo } | { tipo: 'dibujar' } | { tipo: 'falta'; problemas: Problema[] }

export function App() {
  const [editor, enviar] = useReducer(reducir, undefined, () => abrir(vacio(), false))
  const [dialogo, setDialogo] = useState<Dialogo | undefined>({ tipo: 'abrir' })
  const [ia, setIA] = useState<string | null | false>()
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  /** Lo último que dibujó la IA, para poder deshacerlo. */
  const [dibujo, setDibujo] = useState<{ antes: Flujo; despues: Flujo; explicacion: string }>()
  const { flujo } = editor
  const cambios = hayCambios(editor)
  // En un flujo grande, revisarlo tarda más que un movimiento del ratón: se hace cuando hay un momento libre.
  const revisado = useDeferredValue(flujo)
  const problemas = useMemo(() => problemasDe(revisado), [revisado])
  const ultimo = useRef(flujo)
  useLayoutEffect(() => { ultimo.current = flujo }, [flujo])
  const cerrar = () => setDialogo(undefined)

  useEffect(() => { pedirEstado().then((e) => setIA(e.ia), () => setIA(false)) }, [])

  const guardar = async (flujo = ultimo.current) => {
    setGuardando(true)
    try {
      await guardarFlujo(flujo)
      enviar({ tipo: 'guardado', flujo })
      setError('')
    } finally {
      setGuardando(false)
    }
  }
  const avisar = (e: unknown) => setError(`No se guardó el flujo. ${mensajeDe(e)} Tus cambios siguen en esta pestaña: no la cierres.`)
  const guardarAqui = () => void guardar().catch(avisar)
  // Un proyecto sin su flujo guardado no se podría volver a crear desde el editor.
  const crear = async () => {
    const faltan = problemasDe(flujo)
    if (faltan.length) return setDialogo({ tipo: 'falta', problemas: faltan })
    try {
      let f = flujo
      // Si se edita mientras se guarda, se guarda otra vez: el código sale siempre de lo que se ve.
      if (cambios || !editor.enDisco) do { f = ultimo.current; await guardar(f) } while (f !== ultimo.current)
      setDialogo({ tipo: 'codigo', flujo: f })
    } catch (e) { avisar(e) }
  }

  /** `despues` es el diálogo que sigue, si hay alguno. */
  const elegir = (nuevo: Flujo, enDisco: boolean, despues?: Dialogo) => {
    const seguir = () => { enviar({ tipo: 'abrir', flujo: nuevo, enDisco }); setError(''); setDibujo(undefined); setDialogo(despues) }
    if (cambios) setDialogo({ tipo: 'descartar', seguir })
    else seguir()
  }

  const alDibujar = (despues: Flujo, explicacion: string) => {
    enviar({ tipo: 'redibujar', flujo: despues })
    setDibujo({ antes: flujo, despues, explicacion })
    cerrar()
  }

  const alPulsar = useEffectEvent((ev: KeyboardEvent) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return
    const tecla = ev.key.toLowerCase()
    if (tecla === 's') {
      ev.preventDefault()
      if (!dialogo && !guardando) guardarAqui()
    } else if ((tecla === 'z' || tecla === 'y') && !dialogo) {
      // Dentro de un texto, el navegador ya deshace lo que se escribe.
      if (ev.target instanceof Element && ev.target.matches('textarea, input:not([type="checkbox"])')) return
      ev.preventDefault()
      enviar({ tipo: tecla === 'y' || ev.shiftKey ? 'rehacer' : 'deshacer' })
    }
  })
  // Al cerrar la pestaña solo el navegador puede avisar.
  const alSalir = useEffectEvent((ev: BeforeUnloadEvent) => { if (cambios) ev.preventDefault() })
  useEffect(() => {
    const tecla = (ev: KeyboardEvent) => alPulsar(ev)
    const salir = (ev: BeforeUnloadEvent) => alSalir(ev)
    addEventListener('keydown', tecla)
    addEventListener('beforeunload', salir)
    return () => { removeEventListener('keydown', tecla); removeEventListener('beforeunload', salir) }
  }, [])

  return (
    <div className="app">
      <header className="barra">
        <h1><img src="/icono.svg" alt="" width="26" height="26" /><span>FlowSketch</span></h1>
        <input className="nombre" aria-label="Nombre del flujo" placeholder="Nombre del flujo" maxLength={80} autoComplete="off" value={flujo.nombre}
          onChange={(ev) => { const nombre = ev.target.value; enviar({ tipo: 'cambiar', cambio: (f) => ({ ...f, nombre }), grupo: 'nombre' }) }} />
        <span className={`estado${cambios ? ' pendiente' : ''}`} role="status">{guardando ? 'Guardando…' : cambios ? 'Cambios sin guardar' : editor.enDisco ? 'Guardado' : 'Nuevo, sin guardar'}</span>
        {ia !== undefined && ia !== false && <span className={`ia${ia ? ' conectada' : ''}`} title="La IA que dibuja el flujo con tus palabras">{ia ? `IA: ${ia}` : 'Sin IA conectada'}</span>}
        <div className="historial">
          <button type="button" aria-label="Deshacer" title="Deshacer (Ctrl+Z)" aria-disabled={!editor.pasado.length} onClick={() => enviar({ tipo: 'deshacer' })}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10H9" /></svg></button>
          <button type="button" aria-label="Rehacer" title="Rehacer (Ctrl+Y)" aria-disabled={!editor.futuro.length} onClick={() => enviar({ tipo: 'rehacer' })}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h5" /></svg></button>
        </div>
        <button type="button" onClick={() => setDialogo({ tipo: 'abrir' })}>Abrir</button>
        <button type="button" disabled={!ia} title={ia === null ? 'No hay ninguna IA conectada' : 'Describe el flujo o un cambio con tus palabras'} onClick={() => setDialogo({ tipo: 'dibujar' })}>Dibujar con IA</button>
        <button type="button" disabled={guardando} onClick={guardarAqui} title="Ctrl+S">Guardar</button>
        <button type="button" className="principal" disabled={guardando} title="Guarda el flujo y crea su proyecto" onClick={() => void crear()}>Crear código</button>
      </header>
      {error && <div className="aviso-error" role="alert"><span>{error}</span><button type="button" className="cerrar" aria-label="Cerrar el aviso" onClick={() => setError('')}>×</button></div>}
      {dibujo && flujo !== dibujo.antes && (
        <div className="aviso-ia">
          <p role="status">{dibujo.explicacion || 'La IA cambió el dibujo.'}</p>
          <button type="button" onClick={() => { enviar({ tipo: 'redibujar', flujo: dibujo.antes }); setDibujo(undefined) }}>{flujo === dibujo.despues ? 'Deshacer' : 'Deshacer, también lo que cambié después'}</button>
          <button type="button" className="cerrar" aria-label="Cerrar el aviso" onClick={() => setDibujo(undefined)}>×</button>
        </div>
      )}
      <ReactFlowProvider key={editor.apertura}>
        <div className="zona">
          <Paleta editor={editor} enviar={enviar} />
          <Lienzo editor={editor} enviar={enviar} bloqueado={!!dialogo} problemas={problemas} />
          <Panel editor={editor} enviar={enviar} ia={ia} problemas={problemas} />
        </div>
      </ReactFlowProvider>
      {dialogo?.tipo === 'abrir' && <DialogoAbrir ia={ia} elegir={elegir} describir={() => elegir(vacio(), false, { tipo: 'dibujar' })} cerrar={cerrar} />}
      {dialogo?.tipo === 'descartar' && <DialogoDescartar nombre={flujo.nombre} guardar={guardar} avisar={avisar} seguir={dialogo.seguir} cerrar={cerrar} />}
      {dialogo?.tipo === 'dibujar' && <DialogoDibujar flujo={flujo} alDibujar={alDibujar} cerrar={cerrar} />}
      {dialogo?.tipo === 'falta' && <DialogoFalta problemas={dialogo.problemas} ir={(id) => { cerrar(); enviar({ tipo: 'ir', id }) }} cerrar={cerrar} />}
      {dialogo?.tipo === 'codigo' && <DialogoCodigo flujo={dialogo.flujo} cerrar={cerrar} />}
    </div>
  )
}
