import { useEffect, useId, useRef, useState, type ClipboardEvent, type Dispatch } from 'react'
import { camposVisibles, MAX_RUTAS, salidasDe, TIPOS, usaIA, type Campo, type Conexion, type Flujo, type Nodo, type Problema, type Salida, type Valor } from '../shared/flujo.ts'
import { borrar, cambiarSalida, configurar, idConexion, nombreMalo, ponerCampo, ponerLista, salidasLibres, modeloComun, unir, usarEnTodos, type Accion, type Editor, type Elemento } from './estado.ts'
import { Icono } from './iconos.tsx'

type Props = { editor: Editor; enviar: Dispatch<Accion>; ia: string | null | undefined | false; problemas: Problema[] }

/** Cada problema lleva a su nodo, si lo tiene. */
export function ListaProblemas({ problemas, ir }: { problemas: Problema[]; ir: (id: string) => void }) {
  return (
    <ul className="problemas">
      {problemas.map(({ nodo, mensaje }, i) => <li key={i}>{nodo ? <button type="button" onClick={() => ir(nodo)}>{mensaje}</button> : mensaje}</li>)}
    </ul>
  )
}

export function Panel({ editor: { flujo, seleccion }, enviar, ia, problemas }: Props) {
  const nodo = seleccion.length === 1 ? flujo.nodos.find((n) => n.id === seleccion[0]) : undefined
  const conexion = seleccion.length === 1 ? flujo.conexiones.find((c) => c.id === seleccion[0]) : undefined
  const eliminar = (texto: string) => <button type="button" className="peligro" onClick={() => enviar({ tipo: 'cambiar', cambio: (f) => borrar(f, seleccion) })}>{texto}</button>

  const sugerencias = <datalist id="modelos-anthropic">{MODELOS_ANTHROPIC.map((m) => <option key={m} value={m} />)}</datalist>

  if (nodo) return <aside className="panel nokey" aria-label="Configurar el nodo"><FormularioNodo key={nodo.id} nodo={nodo} flujo={flujo} enviar={enviar} problemas={problemas.filter((p) => p.nodo === nodo.id)} />{eliminar('Borrar nodo')}{sugerencias}</aside>
  if (conexion) return <aside className="panel nokey" aria-label="Conexión"><FormularioConexion conexion={conexion} flujo={flujo} enviar={enviar} />{eliminar('Borrar conexión')}</aside>
  if (seleccion.length) return <aside className="panel nokey" aria-label="Selección"><h2>{seleccion.length} elementos elegidos</h2>{eliminar('Borrar los elegidos')}</aside>
  return (
    <aside className="panel nokey" aria-label="Ajustes del flujo">
      <h2>Ajustes del flujo</h2>
      <h3>{problemas.length ? 'Qué falta' : 'El flujo está completo'}</h3>
      {problemas.length ? <ListaProblemas problemas={problemas} ir={(id) => enviar({ tipo: 'ir', id })} /> : <p>Ya puedes ejecutarlo.</p>}
      {flujo.nodos.some(usaIA) && <ModeloDeTodos flujo={flujo} enviar={enviar} />}
      <label className="casilla">
        <input type="checkbox" checked={flujo.langsmith} onChange={(ev) => { const langsmith = ev.target.checked; enviar({ tipo: 'cambiar', cambio: (f) => ({ ...f, langsmith }) }) }} />
        <span><strong>Registrar ejecuciones en LangSmith</strong><small>Envía los textos de cada ejecución a un servicio externo. Es opcional.</small></span>
      </label>
      <h3>IA para dibujar</h3>
      {ia ? <p>Conectada: <strong>{ia}</strong>.</p> : ia === null
        ? <p>No hay ninguna conectada. Puedes dibujar, guardar y ejecutar igual. Solo hace falta para «Dibujar con IA».</p>
        : <p>{ia === false ? 'No se pudo comprobar si hay una conectada. Guarda el flujo y recarga la página para intentarlo otra vez.' : 'Comprobando…'}</p>}
      {sugerencias}
      <h3>Cómo se usa</h3>
      <ul>
        <li>Pulsa un nodo para configurarlo.</li>
        <li>Para unir dos nodos, acerca el ratón al centro de un lado: aparece un círculo. Arrástralo hasta el otro nodo.</li>
        <li>Pulsa una línea para ver sus opciones. Arrastra un extremo para llevarla a otro lado o nodo.</li>
        <li>Borra lo elegido con la tecla Suprimir. Con Ctrl+Z se deshace cualquier cambio.</li>
      </ul>
    </aside>
  )
}

function FormularioConexion({ conexion: c, flujo, enviar }: { conexion: Conexion; flujo: Flujo; enviar: Dispatch<Accion> }) {
  const id = useId()
  const desde = flujo.nodos.find((n) => n.id === c.desde)!
  const salidas = salidasDe(desde)
  return (
    <>
      <h2>Conexión</h2>
      <p>De <strong>{desde.nombre}</strong> a <strong>{flujo.nodos.find((n) => n.id === c.hasta)?.nombre}</strong>.</p>
      {salidas.length > 1 && (
        <div className="campo">
          <label htmlFor={`${id}-salida`}>Salida</label>
          <select id={`${id}-salida`} value={c.salida} aria-describedby={`${id}-ayuda`}
            onChange={(ev) => { const salida = ev.target.value as Salida; enviar({ tipo: 'cambiar', cambio: (f) => cambiarSalida(f, c.id, salida), seleccion: [idConexion(c.desde, salida, c.hasta)] }) }}>
            {salidas.map(([s, texto]) => <option key={s} value={s}>{texto}{s !== c.salida && flujo.conexiones.some((x) => x.desde === c.desde && x.salida === s) ? ' (en uso)' : ''}</option>)}
          </select>
          <small id={`${id}-ayuda`}>Si eliges una en uso, las dos líneas se intercambian.</small>
        </div>
      )}
      <p><small>Para llevarla a otro lado o a otro nodo, arrastra uno de sus extremos.</small></p>
    </>
  )
}

/** Conecta el nodo con otro sin usar el ratón. */
function Conectar({ nodo, flujo, enviar }: { nodo: Nodo; flujo: Flujo; enviar: Dispatch<Accion> }) {
  const id = useId()
  const [salida, setSalida] = useState<Salida>()
  const [destino, setDestino] = useState('')
  const [hecho, setHecho] = useState('')
  const libres = salidasLibres(flujo, nodo)
  const elegida = libres.some(([s]) => s === salida) ? salida! : libres[0]?.[0]
  const destinos = flujo.nodos.filter((n) => n.id !== nodo.id && TIPOS[n.tipo].entrada && !flujo.conexiones.some((c) => c.id === idConexion(nodo.id, elegida ?? 'salida', n.id)))
  const valido = destinos.some((n) => n.id === destino) ? destino : ''
  return (
    <div className="campo aparte" role="group" aria-labelledby={`${id}-titulo`}>
      <span className="titulo" id={`${id}-titulo`}>Conectar con otro nodo</span>
      {!elegida ? <small>Todas las salidas están conectadas. Elige una línea para cambiarla.</small> : (
        <>
          {libres[0]![1] && <><label htmlFor={`${id}-salida`}>Salida</label><select id={`${id}-salida`} value={elegida} onChange={(ev) => setSalida(ev.target.value as Salida)}>{libres.map(([s, texto]) => <option key={s} value={s}>{texto}</option>)}</select></>}
          <label htmlFor={`${id}-destino`}>Destino</label>
          <select id={`${id}-destino`} value={valido} onChange={(ev) => { setDestino(ev.target.value); setHecho('') }}><option value="">Elige un nodo</option>{destinos.map((n) => <option key={n.id} value={n.id}>{n.nombre || 'Sin nombre'}</option>)}</select>
          <button type="button" disabled={!valido} onClick={() => {
            enviar({ tipo: 'cambiar', cambio: (f) => unir(f, { desde: nodo.id, salida: elegida, hasta: valido }) })
            setHecho(`Conectado con «${destinos.find((n) => n.id === valido)?.nombre}».`)
            setDestino('')
          }}>Conectar</button>
        </>
      )}
      <small role="status">{hecho}</small>
    </div>
  )
}

/** El modelo de todos los nodos a la vez. Cada nodo se puede cambiar después por separado. */
function ModeloDeTodos({ flujo, enviar }: { flujo: Flujo; enviar: Dispatch<Accion> }) {
  const id = useId()
  const comun = modeloComun(flujo)
  const poner = (clave: 'proveedor' | 'modelo' | 'modeloClaude', valor: Valor, grupo?: string) => enviar({ tipo: 'cambiar', cambio: (f) => usarEnTodos(f, clave, valor), grupo })
  const lista = (clave: 'proveedor' | 'modeloClaude', etiqueta: string) => (
    <div className="campo">
      <label htmlFor={`${id}-${clave}`}>{etiqueta}</label>
      <select id={`${id}-${clave}`} value={comun[clave] ?? ''} onChange={(ev) => poner(clave, ev.target.value)}>
        {comun[clave] === undefined && <option value="" disabled>Varios</option>}
        {TIPOS.modelo.campos.find((c) => c.clave === clave)!.opciones!.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </div>
  )
  return (
    <div className="modelo-todos" role="group" aria-labelledby={`${id}-titulo`}>
      <h3 id={`${id}-titulo`}>Modelo de todos los nodos</h3>
      {lista('proveedor', 'Proveedor')}
      {comun.proveedor === 'claude-code' && lista('modeloClaude', 'Modelo')}
      {comun.proveedor && comun.proveedor !== 'claude-code' && (
        <div className="campo">
          <label htmlFor={`${id}-modelo`}>Modelo</label>
          <input id={`${id}-modelo`} list={comun.proveedor === 'anthropic' ? 'modelos-anthropic' : undefined} value={comun.modelo ?? ''} placeholder={comun.modelo === undefined ? 'Varios' : 'Escribe el identificador'} autoComplete="off" onChange={(ev) => poner('modelo', ev.target.value, 'modelo de todos')} />
          <small>Este proveedor necesita una clave de pago.</small>
        </div>
      )}
      <small>Cambia todos los nodos con IA. Para usar otro en uno solo, elígelo en ese nodo.</small>
    </div>
  )
}
const MODELOS_ANTHROPIC = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2']

const enfocar = (e: HTMLElement | null) => e?.focus()

/** Las instrucciones todavía no se pueden usar. Solo aparecen si el flujo ya las traía, para poder leerlas y borrarlas. */
function Instrucciones({ nodo, enviar }: { nodo: Nodo; enviar: Dispatch<Accion> }) {
  const id = useId()
  const [habia] = useState(!!nodo.notas.trim())
  if (!habia) return null
  if (!nodo.notas.trim()) return <p className="aparte" role="status" tabIndex={-1} ref={enfocar}>Instrucciones borradas.</p>
  return (
    <div className="campo aparte">
      <label htmlFor={`${id}-notas`}>Instrucciones para la IA</label>
      <textarea id={`${id}-notas`} rows={3} readOnly value={nodo.notas} aria-describedby={`${id}-ayuda`} />
      <small id={`${id}-ayuda`}>Todavía no funcionan. Bórralas para poder crear el código.</small>
      <button type="button" onClick={() => enviar({ tipo: 'cambiar', cambio: (f) => configurar(f, nodo.id, () => ({ notas: '' })) })}>Borrar instrucciones</button>
    </div>
  )
}

function FormularioNodo({ nodo, flujo, enviar, problemas }: { nodo: Nodo; flujo: Flujo; enviar: Dispatch<Accion>; problemas: Problema[] }) {
  const def = TIPOS[nodo.tipo]
  const deOrquestador = flujo.conexiones.some((c) => c.hasta === nodo.id && flujo.nodos.some((n) => n.id === c.desde && n.tipo === 'orquestador'))
  const datos: [string, string][] = [...(deOrquestador ? [['tarea', 'Tarea que le toca'] as [string, string]] : []), ['entrada', 'Lo que escribió la persona'], ['anterior', 'Resultado del paso anterior'],
    ...flujo.nodos.filter((n) => n.id !== nodo.id && n.tipo !== 'fin' && n.tipo !== 'inicio' && n.nombre.trim()).map((n): [string, string] => [n.nombre.trim(), n.nombre])]
  return (
    <>
      <header><Icono tipo={nodo.tipo} /><div><h2>{def.etiqueta}</h2><p>{def.resumen}</p></div></header>
      {problemas.length > 0 && <div className="pendiente-nodo"><strong>Qué falta aquí</strong><ul>{problemas.map((p, i) => <li key={i}>{p.mensaje}</li>)}</ul></div>}
      <CampoNombre nodo={nodo} nodos={flujo.nodos} enviar={enviar} />
      {camposVisibles(nodo).map((c) => c.tipo === 'lista'
        ? <CampoLista key={c.clave} campo={c} rutas={nodo.tipo === 'rutas'} valor={String(nodo.config[c.clave])} poner={(elementos, escribiendo) => enviar({ tipo: 'cambiar', cambio: (f) => ponerLista(f, nodo.id, c.clave, elementos), grupo: escribiendo ? `${nodo.id} ${c.clave}` : undefined })} />
        : <CampoNodo key={c.clave} campo={c} sugerencias={c.clave === 'modelo' && nodo.config.proveedor === 'anthropic' ? 'modelos-anthropic' : undefined} valor={nodo.config[c.clave] ?? c.defecto} poner={(v, escribiendo) => enviar({ tipo: 'cambiar', cambio: (f) => ponerCampo(f, nodo.id, c.clave, v), grupo: escribiendo ? `${nodo.id} ${c.clave}` : undefined })} datos={datos} />)}
      {nodo.tipo !== 'fin' && <Conectar nodo={nodo} flujo={flujo} enviar={enviar} />}
      <Instrucciones nodo={nodo} enviar={enviar} />
    </>
  )
}

/** Un nombre que no vale no entra en el flujo: así las referencias de otros nodos nunca cambian de destino. */
function CampoNombre({ nodo, nodos, enviar }: { nodo: Nodo; nodos: Nodo[]; enviar: Dispatch<Accion> }) {
  const id = useId()
  const [borrador, setBorrador] = useState<string>()
  const antes = useRef(nodo.nombre)
  const malo = borrador === undefined ? undefined : nombreMalo(nodos, nodo.id, borrador)
  const cambiar = (texto: string) => {
    setBorrador(texto)
    enviar({ tipo: 'renombrar', id: nodo.id, nombre: nombreMalo(nodos, nodo.id, texto) ? antes.current : texto })
  }
  return (
    <div className="campo">
      <label htmlFor={id}>Nombre</label>
      <input id={id} value={borrador ?? nodo.nombre} maxLength={60} autoComplete="off" aria-invalid={!!malo} aria-describedby={malo ? `${id}-malo` : undefined}
        onFocus={() => { antes.current = nodo.nombre }} onChange={(ev) => cambiar(ev.target.value)} onBlur={() => setBorrador(undefined)} />
      {malo && <small id={`${id}-malo`} className="error" role="alert">{malo} Se conserva «{antes.current}».</small>}
    </div>
  )
}

function CampoNodo({ campo: c, valor, poner, datos, sugerencias }: { campo: Campo; sugerencias?: string; valor: Valor; poner: (v: Valor, escribiendo?: boolean) => void; datos: [string, string][] }) {
  const id = useId()
  const area = useRef<HTMLTextAreaElement>(null)
  const [insertando, setInsertando] = useState(false)
  // Un número a medio escribir no entra en el flujo: así siempre se puede guardar.
  const [borrador, setBorrador] = useState<string>()
  const conDatos = c.plantilla && c.tipo === 'parrafo'
  const comun = { id, 'aria-describedby': c.ayuda ? `${id}-ayuda` : undefined }
  const insertar = (dato: string) => {
    const { selectionStart: a, selectionEnd: b } = area.current!
    const t = `{{${dato}}}`
    poner(`${String(valor).slice(0, a)}${t}${String(valor).slice(b)}`)
    setInsertando(false)
    requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(a + t.length, a + t.length) })
  }
  const valido = (t: string) => t.trim() !== '' && Number.isInteger(Number(t)) && Number(t) >= (c.min ?? -Infinity) && Number(t) <= (c.max ?? Infinity)
  const malo = borrador !== undefined && !valido(borrador)
  return (
    <div className="campo">
      <div className="campo-cabeza">
        <label htmlFor={id}>{c.etiqueta} {c.opcional && <em>opcional</em>}</label>
        {conDatos && <button type="button" className="insertar" aria-label={`Insertar dato en ${c.etiqueta}`} aria-expanded={insertando} aria-controls={`${id}-datos`} onClick={() => setInsertando(!insertando)}>Insertar dato</button>}
      </div>
      {conDatos && (
        <div className="datos" id={`${id}-datos`} role="group" aria-label={`Datos para ${c.etiqueta}`} hidden={!insertando}>
          {datos.map(([dato, texto]) => <button key={dato} type="button" title={`{{${dato}}}`} onClick={() => insertar(dato)}>{texto}</button>)}
        </div>
      )}
      {c.tipo === 'opcion' && <select {...comun} value={valor} onChange={(ev) => poner(ev.target.value)}>{c.opciones?.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}
      {c.tipo === 'texto' && <input {...comun} list={sugerencias} value={valor} placeholder={c.clave === 'modelo' ? 'Escribe el identificador' : undefined} maxLength={20_000} autoComplete="off" onChange={(ev) => poner(ev.target.value, true)} />}
      {c.tipo === 'parrafo' && <textarea {...comun} ref={area} rows={4} value={valor} maxLength={20_000} onChange={(ev) => poner(ev.target.value, true)} />}
      {c.tipo === 'numero' && <input {...comun} type="number" min={c.min} max={c.max} value={borrador ?? valor} aria-invalid={malo}
        onChange={(ev) => { setBorrador(ev.target.value); if (valido(ev.target.value)) poner(Number(ev.target.value), true) }} onBlur={() => setBorrador(undefined)} />}
      {malo && <small className="error" role="alert">Escribe un número entero entre {c.min} y {c.max}. Se conserva {valor}.</small>}
      {c.ayuda && <small id={`${id}-ayuda`}>{c.ayuda}</small>}
    </div>
  )
}

/** Al copiar una ruta, Windows la pone entre comillas. */
const sinComillas = (t: string) => t.replace(/^\s*"([^"]*)"\s*$/, '$1')

function CampoLista({ campo: c, rutas, valor, poner }: { campo: Campo; rutas: boolean; valor: string; poner: (e: Elemento[], escribiendo?: boolean) => void }) {
  const id = useId()
  const grupo = useRef<HTMLDivElement>(null)
  // Una fila en blanco no entra en el flujo. `antes` es el camino que se está volviendo a escribir: conserva su nombre y su conexión.
  const [blanco, setBlanco] = useState<{ fila: number; antes?: number }>()
  const [enfocar, setEnfocar] = useState<number>()
  const guardados = valor.split('\n').filter((t) => t.trim())
  const filas: Elemento[] = guardados.map((texto, antes) => ({ texto, antes }))
  if (blanco) filas.splice(blanco.fila, blanco.antes === undefined ? 0 : 1, { texto: '', antes: blanco.antes })
  if (!filas.length) filas.push({ texto: '' })
  const guardar = (nuevas: Elemento[], escribiendo?: boolean) => poner(nuevas.map((f) => (f.texto.trim() || f.antes === undefined ? f : { ...f, texto: guardados[f.antes]! })).filter((f) => f.texto.trim()), escribiendo)
  const limpiar = (t: string) => (rutas ? t : sinComillas(t))

  const escribir = (i: number, texto: string) => {
    const { antes } = filas[i]!
    if (texto.trim()) {
      if (blanco?.fila === i) setBlanco(undefined)
      guardar(filas.map((f, j) => (j === i ? { antes, texto: limpiar(texto) } : f)), true)
    } else if (rutas && antes !== undefined) setBlanco({ fila: i, antes })
    else { setBlanco({ fila: i }); guardar(filas.filter((_, j) => j !== i), true) }
  }
  const pegar = (i: number, ev: ClipboardEvent) => {
    const textos = ev.clipboardData.getData('text').split(/\r?\n/).map((t) => limpiar(t).trim()).filter(Boolean)
    if (textos.length < 2) return
    ev.preventDefault()
    setBlanco(undefined)
    const nuevas = [...filas.slice(0, i), ...(filas[i]!.texto.trim() ? [filas[i]!] : []), ...textos.map((texto) => ({ texto })), ...filas.slice(i + 1)]
    guardar(rutas ? nuevas.slice(0, MAX_RUTAS) : nuevas)
  }
  const cambiar = (nuevas: Elemento[], foco: number) => { setBlanco(undefined); guardar(nuevas); setEnfocar(foco) }
  const mover = (i: number, j: number) => { const n = [...filas]; [n[i], n[j]] = [n[j]!, n[i]!]; cambiar(n, j) }
  useEffect(() => {
    if (enfocar === undefined) return
    grupo.current?.querySelectorAll('input')[enfocar]?.focus()
    setEnfocar(undefined)
  }, [enfocar])

  const lleno = rutas && filas.length >= MAX_RUTAS
  return (
    <div className="campo" role="group" aria-labelledby={id} aria-describedby={`${id}-ayuda`} ref={grupo}>
      <span className="titulo" id={id}>{c.etiqueta}</span>
      {filas.map((f, i) => (
        <div className="elemento" key={i}>
          <input aria-label={`${c.etiqueta}, ${i + 1}`} value={f.texto} maxLength={rutas ? 60 : 2000} autoComplete="off" spellCheck={rutas}
            placeholder={f.antes !== undefined ? guardados[f.antes] : rutas ? 'Nombre del camino' : 'Pega la ruta de una carpeta o un enlace'}
            onChange={(ev) => escribir(i, ev.target.value)} onPaste={(ev) => pegar(i, ev)} onBlur={() => { if (blanco?.antes !== undefined) setBlanco(undefined) }} />
          {rutas && <button type="button" aria-label={`Subir ${f.texto}`} title="Subir" disabled={i === 0} onClick={() => mover(i, i - 1)}>↑</button>}
          {rutas && <button type="button" aria-label={`Bajar ${f.texto}`} title="Bajar" disabled={i === filas.length - 1} onClick={() => mover(i, i + 1)}>↓</button>}
          {(rutas || filas.length > 1 || f.texto) && <button type="button" aria-label={`Quitar ${f.texto || 'la fila vacía'}`} title="Quitar" disabled={rutas && filas.length <= 2} onClick={() => cambiar(filas.filter((_, j) => j !== i), Math.max(0, i - 1))}>×</button>}
        </div>
      ))}
      <button type="button" className="anadir" disabled={lleno} onClick={() => {
        const libre = filas.findIndex((f) => !f.texto && f.antes === undefined)
        if (libre < 0) setBlanco({ fila: filas.length })
        setEnfocar(libre < 0 ? filas.length : libre)
      }}>{rutas ? 'Añadir camino' : 'Añadir otra carpeta o enlace'}</button>
      <small id={`${id}-ayuda`}>{c.ayuda}</small>
    </div>
  )
}
