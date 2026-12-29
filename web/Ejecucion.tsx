import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { nombreArchivo, usaIA, type Flujo } from '../shared/flujo.ts'
import { FORMATOS, leerCsv, leerMarkdown, type Entrega, type Trozo } from '../shared/salida.ts'
import type { Documentos } from '../server/ejecutar.ts'
import { guardarDocumento, listarDocumentos, mensajeDe } from './api.ts'
import type { Control } from './ejecucion.ts'

export function Copiar({ texto, que }: { texto: string; que: string }) {
  const [estado, setEstado] = useState('Copiar')
  return <button type="button" className="copiar" aria-label={`${estado}: ${que}`} onClick={() => navigator.clipboard.writeText(texto).then(() => setEstado('Copiado'), () => setEstado('No se pudo copiar'))}>{estado}</button>
}

const Trozos = ({ trozos }: { trozos: Trozo[] }) => trozos.map(({ texto, estilo, enlace }, i) =>
  enlace ? <a key={i} href={enlace} target="_blank" rel="noreferrer">{texto}</a>
    : estilo === 'negrita' ? <strong key={i}>{texto}</strong> : estilo === 'cursiva' ? <em key={i}>{texto}</em> : estilo === 'codigo' ? <code key={i}>{texto}</code> : texto)

function Tabla({ filas }: { filas: ReactNode[][] }) {
  const [titulos = [], ...resto] = filas
  return (
    <div className="tabla" tabIndex={0} role="group" aria-label="Tabla">
      <table><thead><tr>{titulos.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead><tbody>{resto.map((f, i) => <tr key={i}>{f.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table>
    </div>
  )
}

function Texto({ texto }: { texto: string }) {
  return <div className="texto">{leerMarkdown(texto).map((b, i) => {
    switch (b.tipo) {
      case 'titulo': return <p key={i} className={`titulo-${Math.min(b.nivel, 3)}`} role="heading" aria-level={Math.min(b.nivel + 3, 6)}><Trozos trozos={b.trozos} /></p>
      case 'parrafo': return <p key={i}><Trozos trozos={b.trozos} /></p>
      case 'punto': return <p key={i} className="punto" style={{ marginLeft: b.nivel * 18 }}><span>{b.marca}</span><span><Trozos trozos={b.trozos} /></span></p>
      case 'codigo': return <pre key={i} tabIndex={0}>{b.texto}</pre>
      case 'tabla': return <Tabla key={i} filas={b.filas.map((f) => f.map((c) => <Trozos trozos={c} />))} />
    }
  })}</div>
}

function Resultado({ entrega: { titulo, formato, texto, archivo, aviso }, proyecto, carpeta, solo }: { entrega: Entrega; proyecto: string; carpeta?: string; solo: boolean }) {
  const descarga = archivo ? (carpeta ? `/api/resultados-en?carpeta=${encodeURIComponent(carpeta)}&archivo=${encodeURIComponent(archivo)}` : `/api/resultados/${proyecto}/${archivo}`) : ''
  return (
    <section className="resultado" aria-label={titulo}>
      <header>
        <h3>{solo ? 'Resultado' : titulo}</h3>
        <span className="formato">{FORMATOS.find(([f]) => f === formato)![1]}</span>
        <Copiar texto={texto} que="resultado" />
        {archivo && <a className="boton principal" href={descarga} download>Descargar</a>}
      </header>
      {aviso && <p className="aviso-error">{aviso}</p>}
      {formato === 'codigo' || formato === 'json' ? <pre tabIndex={0}>{texto}</pre> : formato === 'tabla' ? <Tabla filas={leerCsv(texto)} /> : <Texto texto={texto} />}
    </section>
  )
}

const enBase64 = (a: File) => new Promise<string>((listo, fallar) => {
  const l = new FileReader()
  l.onload = () => listo(String(l.result).split(',')[1] ?? '')
  l.onerror = () => fallar(new Error(`No se pudo leer «${a.name}».`))
  l.readAsDataURL(a)
})

/** Las carpetas de documentos del proyecto, para llenarlas sin salir del editor. */
function Archivos({ flujo }: { flujo: Flujo }) {
  const [carpetas, setCarpetas] = useState<Documentos>([])
  const [error, setError] = useState('')
  const [subiendo, setSubiendo] = useState(false)
  useEffect(() => { listarDocumentos(flujo).then(setCarpetas, (e) => setError(mensajeDe(e))) }, [flujo])
  const subir = async (carpeta: string, archivos: File[]) => {
    setSubiendo(true)
    setError('')
    const fallos: string[] = []
    for (const a of archivos) {
      try { setCarpetas(await guardarDocumento(flujo, carpeta, a.name, await enBase64(a))) } catch (e) { fallos.push(mensajeDe(e)) }
    }
    setError(fallos.join('\n'))
    setSubiendo(false)
  }
  return carpetas.length || error ? (
    <div className="archivos-flujo">
      {carpetas.map(({ carpeta, archivos, aviso }) => (
        <div key={carpeta} className="suelta" onDragOver={(ev) => { if (ev.dataTransfer.types.includes('Files')) ev.preventDefault() }} onDrop={(ev) => { ev.preventDefault(); void subir(carpeta, [...ev.dataTransfer.files]) }}>
          <span><strong>{carpeta}</strong><small role="status">{subiendo ? 'Añadiendo…' : archivos.length ? `${archivos.length === 1 ? '1 documento' : `${archivos.length} documentos`}: ${archivos.slice(0, 4).join(', ')}${archivos.length > 4 ? '…' : ''}` : 'Sin documentos todavía. Añádelos o suéltalos aquí.'}</small>{aviso && <small role="status">{aviso}</small>}</span>
          <label className="boton">Añadir documentos<input type="file" multiple disabled={subiendo} accept=".pdf,.docx,.pptx,.md,.markdown,.txt,.csv" onChange={(ev) => { const a = [...ev.target.files!]; ev.target.value = ''; void subir(carpeta, a) }} /></label>
        </div>
      ))}
      {error && <p className="aviso-error" role="alert">{error}</p>}
    </div>
  ) : null
}

const AVISO_GOOGLE = 'La página de Google se abre en otra pestaña. Al terminar, el flujo sigue solo.'

/** Qué sesión o clave usa el flujo, según los proveedores de sus nodos con IA. */
function ayudaProveedor(flujo: Flujo): string {
  const proveedores = [...new Set(flujo.nodos.filter(usaIA).map((n) => String(n.config.proveedor)))]
  if (!proveedores.length) return ''
  if (proveedores.length > 1) return ' Usa la sesión o la clave del proveedor elegido.'
  if (proveedores[0] === 'cursor') return ' Usa la sesión de Cursor.'
  if (proveedores[0] === 'antigravity') return ' Usa la sesión de Antigravity.'
  if (proveedores[0] === 'claude-code') return ' Usa tu suscripción de Claude.'
  return ''
}

const textoReanudar = (reanudar: { hechos: string[]; ultimo?: { nombre: string; resultado: string }; parado?: { nombre: string } }) => {
  const donde = reanudar.parado ? ` en «${reanudar.parado.nombre}»` : reanudar.hechos.length ? ` después de ${reanudar.hechos.length === 1 ? 'un paso' : `${reanudar.hechos.length} pasos`}` : ''
  const ultimo = reanudar.ultimo ? ` Lo último que entregó «${reanudar.ultimo.nombre}»: ${reanudar.ultimo.resultado || '(vacío)'}.` : ''
  return `Este flujo se quedó a medias${donde}.${ultimo || ' ¿Quieres continuar por donde se dejó?'}`
}

/** La franja bajo el lienzo donde se ejecuta el flujo. */
export function PanelEjecucion({ control, flujo }: { control: Control; flujo: Flujo }) {
  const id = useId()
  const { ejecucion } = control
  const [entrada, setEntrada] = useState('')
  const [segundos, setSegundos] = useState(0)
  const cuadro = useRef<HTMLTextAreaElement>(null)
  const cabeza = useRef<HTMLHeadingElement>(null)
  const fase = ejecucion?.fase
  const aprobacion = ejecucion?.aprobaciones[0]
  useEffect(() => { if (fase === 'pregunta') cuadro.current?.focus(); else if (fase === 'lista' || fase === 'error' || fase === 'cambiados') cabeza.current?.focus() }, [fase])
  useEffect(() => { if (aprobacion) cabeza.current?.focus() }, [aprobacion?.id])
  useEffect(() => {
    if (fase !== 'marcha') return
    const inicio = Date.now()
    setSegundos(0)
    const reloj = setInterval(() => setSegundos(Math.round((Date.now() - inicio) / 1000)), 1000)
    return () => clearInterval(reloj)
  }, [fase])
  if (!ejecucion) return null
  const { marcha, proyecto, avisos, rastros, google, error, entregas, cambiados, reanudar } = ejecucion
  const soloEjecutar = !!flujo.peticion
  const textoInicio = (flujo.peticion || entrada).trim()
  const correr = (reconectar = false) => { if (textoInicio) void control.correr(textoInicio, reconectar) }
  const seguir = () => { if (reanudar?.entrada) void control.correr(reanudar.entrada, false, true) }
  const trabajando = flujo.nodos.filter((n) => marcha.nodos[n.id] === 'trabaja').map((n) => `«${n.nombre}»`)
  // Lo que quiere hacer una herramienta se muestra tal cual, sin dar formato: es lo que de verdad se hará.
  const deNodo = aprobacion && flujo.nodos.some((n) => n.tipo === 'aprobacion' && n.nombre === aprobacion.titulo && marcha.nodos[n.id] === 'espera')
  const titulo = {
    preparando: 'Preparando el flujo…', cambiados: 'Editaste el código a mano', pregunta: reanudar ? '¿Continuar por donde se dejó?' : !proyecto && !soloEjecutar ? String(flujo.nodos.find((n) => n.tipo === 'inicio')?.config.pregunta ?? '¿Qué necesitas?') : 'Listo para ejecutar', lista: 'Listo', error: error?.alPreparar ? 'No se pudo preparar' : 'El flujo se detuvo',
    marcha: google ? 'Conecta tu cuenta de Google' : aprobacion ? `Tu decisión: ${aprobacion.titulo}` : trabajando.length ? `Trabajando: ${trabajando.join(', ')}` : 'En marcha…',
  }[ejecucion.fase]

  return (
    <section className={`ejecucion en-${ejecucion.fase}`} aria-labelledby={id}>
      <header>
        <h2 id={id} ref={cabeza} tabIndex={-1} role={fase === 'marcha' || fase === 'preparando' ? 'status' : undefined}>{titulo}</h2>
        {fase === 'marcha' && <><span className="tenue">{segundos} s</span><button type="button" onClick={control.detener}>Detener</button></>}
        {(fase === 'lista' || (fase === 'error' && !error?.alPreparar)) && <button type="button" onClick={() => control.pedir(flujo)}>Ejecutar otra vez</button>}
        {fase !== 'marcha' && <button type="button" className="cerrar" aria-label="Cerrar la ejecución" onClick={control.cerrar}>×</button>}
      </header>
      <div className="ejecucion-cuerpo">
        {fase === 'preparando' && <progress aria-label="Preparando" />}
        {fase === 'cambiados' && (
          <>
            <p>Estos archivos cambiaron desde la última vez que se creó el proyecto: {cambiados.map((c, i) => <span key={c}>{i > 0 && ', '}<code>{c}</code></span>)}. Puedes ejecutarlo con tus cambios, o crearlo de nuevo a partir del dibujo y guardar antes una copia.</p>
            <div className="acciones"><button type="button" onClick={() => void control.usarComoEsta()}>Ejecutar con mis cambios</button><button type="button" className="principal" onClick={() => void control.preparar(true)}>Guardar copia y crear de nuevo</button></div>
          </>
        )}
        {fase === 'pregunta' && reanudar && (
          <>
            <p>{textoReanudar(reanudar)}</p>
            <div className="acciones"><button type="button" onClick={() => void control.olvidar(flujo)}>Empezar de nuevo</button><button type="button" className="principal" onClick={seguir}>Continuar</button></div>
          </>
        )}
        {fase === 'pregunta' && !reanudar && (
          <form onSubmit={(ev) => { ev.preventDefault(); correr() }}>
            {proyecto?.resumen && <p role="status">{proyecto.resumen}</p>}
            {proyecto?.respaldo && <div className="ruta"><span>Lo que editaste a mano está en <code>{proyecto.respaldo}</code></span><Copiar texto={proyecto.respaldo} que="carpeta de la copia" /></div>}
            {proyecto && <Archivos flujo={ejecucion.flujo!} />}
            <div className="entrada">
              {soloEjecutar ? <p>El flujo ya sabe qué hacer con lo que pediste.</p> : <label htmlFor={`${id}-entrada`}>{String(flujo.nodos.find((n) => n.tipo === 'inicio')?.config.pregunta ?? '')}</label>}
              <div>
                {!soloEjecutar && <textarea id={`${id}-entrada`} ref={cuadro} rows={2} value={entrada} onChange={(ev) => setEntrada(ev.target.value)}
                  onKeyDown={(ev) => { if (ev.key === 'Enter' && !ev.shiftKey && !ev.nativeEvent.isComposing) { ev.preventDefault(); correr() } }} aria-describedby={`${id}-ayuda`} />}
                <button type="submit" className="principal" disabled={!textoInicio}>Ejecutar</button>
              </div>
              {!soloEjecutar && <small id={`${id}-ayuda`}>Intro para ejecutar, Mayús+Intro para otra línea.{ayudaProveedor(flujo)}</small>}
            </div>
          </form>
        )}
        {fase === 'marcha' && google && <div className="decision"><p>{AVISO_GOOGLE}</p><div className="acciones"><a className="boton principal" href={google} target="_blank" rel="noreferrer">Conectar con Google</a></div></div>}
        {fase === 'marcha' && aprobacion && (
          <div className="decision" key={aprobacion.id}>
            <div className="detalle" tabIndex={0} role="group" aria-label="Lo que vas a decidir">{deNodo ? <Texto texto={aprobacion.detalle} /> : aprobacion.detalle}</div>
            <div className="acciones"><button type="button" onClick={() => control.responder(aprobacion.id, false)}>Rechazar</button><button type="button" className="principal" onClick={() => control.responder(aprobacion.id, true)}>Aprobar</button></div>
          </div>
        )}
        {fase === 'error' && (
          <>
            <p className="aviso-error" role="alert">{error!.mensaje}</p>
            {reanudar && (reanudar.parado || reanudar.ultimo) && <p>{textoReanudar(reanudar)}</p>}
            <div className="acciones">
              {error!.google && <button type="button" onClick={() => correr(true)}>Conectar otra vez con Google</button>}
              {error!.alPreparar && <button type="button" className="principal" onClick={() => void control.preparar()}>Reintentar</button>}
              {!error!.alPreparar && reanudar?.entrada && <button type="button" className="principal" onClick={seguir}>Continuar por donde se dejó</button>}
            </div>
          </>
        )}
        {fase === 'lista' && proyecto?.resumen && <p role="status">{proyecto.resumen}</p>}
        {fase === 'lista' && entregas.map((e, i) => <Resultado key={i} entrega={e} proyecto={nombreArchivo(ejecucion.flujo!.nombre)} carpeta={ejecucion.flujo?.carpeta} solo={entregas.length === 1} />)}
        {rastros.length > 0 && (fase === 'marcha' || fase === 'lista' || fase === 'error') && (
          <details className="avisos rastros" open={fase === 'marcha'}>
            <summary>Qué hizo cada nodo ({rastros.length})</summary>
            <ul>{rastros.map((r) => <li key={r.id}><strong>{r.nombre}</strong>: {r.accion}{r.estado === 'falla' ? ' → falló' : r.resultado !== undefined ? ` → ${r.resultado || '(vacío)'}` : r.estado === 'trabaja' ? '…' : ''}</li>)}</ul>
          </details>
        )}
        {avisos.length > 0 && <details className="avisos"><summary>Lo que fue contando el flujo ({avisos.length})</summary><ul>{avisos.map((a, i) => <li key={i}>{a}</li>)}</ul></details>}
        {proyecto && fase !== 'marcha' && (
          <details>
            <summary>Ver el código</summary>
            <div className="ruta"><code>{proyecto.carpeta}</code><Copiar texto={proyecto.carpeta} que="carpeta del proyecto" /></div>
            <pre tabIndex={0} aria-label="Código del flujo">{proyecto.codigo}</pre>
          </details>
        )}
      </div>
    </section>
  )
}
