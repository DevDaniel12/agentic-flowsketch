import { useId, useRef, useState, type Dispatch } from 'react'
import { camposVisibles, salidasDe, TIPOS, type Campo, type Flujo, type Nodo, type Valor } from '../shared/flujo.ts'
import { borrar, configurar, nombreMalo, type Accion, type Editor } from './estado.ts'
import { Icono } from './iconos.tsx'

type Props = { editor: Editor; enviar: Dispatch<Accion>; ia: string | null | undefined | false }

export function Panel({ editor: { flujo, seleccion }, enviar, ia }: Props) {
  const nodo = seleccion.length === 1 ? flujo.nodos.find((n) => n.id === seleccion[0]) : undefined
  const conexion = seleccion.length === 1 ? flujo.conexiones.find((c) => c.id === seleccion[0]) : undefined
  const eliminar = (texto: string) => <button type="button" className="peligro" onClick={() => enviar({ tipo: 'cambiar', cambio: (f) => borrar(f, seleccion) })}>{texto}</button>

  if (nodo) return <aside className="panel nokey" aria-label="Configurar el nodo"><FormularioNodo key={nodo.id} nodo={nodo} flujo={flujo} enviar={enviar} ia={ia} />{eliminar('Borrar nodo')}</aside>
  if (conexion) {
    const desde = flujo.nodos.find((n) => n.id === conexion.desde)!
    const salida = salidasDe(desde).find(([s]) => s === conexion.salida)?.[1]
    return (
      <aside className="panel nokey" aria-label="Conexión">
        <h2>Conexión</h2>
        <p>De <strong>{desde.nombre}</strong>{salida && <> (salida «{salida}»)</>} a <strong>{flujo.nodos.find((n) => n.id === conexion.hasta)?.nombre}</strong>.</p>
        {eliminar('Borrar conexión')}
      </aside>
    )
  }
  if (seleccion.length) return <aside className="panel nokey" aria-label="Selección"><h2>{seleccion.length} elementos elegidos</h2>{eliminar('Borrar los elegidos')}</aside>
  return (
    <aside className="panel nokey" aria-label="Ajustes del flujo">
      <h2>Ajustes del flujo</h2>
      <label className="casilla">
        <input type="checkbox" checked={flujo.langsmith} onChange={(ev) => { const langsmith = ev.target.checked; enviar({ tipo: 'cambiar', cambio: (f) => ({ ...f, langsmith }) }) }} />
        <span><strong>Registrar ejecuciones en LangSmith</strong><small>Envía los textos de cada ejecución a un servicio externo. Es opcional.</small></span>
      </label>
      <h3>Inteligencia artificial</h3>
      {ia ? <p>Conectada: <strong>{ia}</strong>.</p> : ia === null
        ? <p>No hay ninguna conectada. Puedes dibujar, guardar y crear el código igual. Solo hace falta para «Dibujar con IA» y para las «Instrucciones para la IA» de un nodo.</p>
        : <p>{ia === false ? 'No se pudo comprobar si hay una conectada. Guarda el flujo y recarga la página para intentarlo otra vez.' : 'Comprobando…'}</p>}
      <h3>Cómo se usa</h3>
      <ul>
        <li>Pulsa un nodo para configurarlo.</li>
        <li>Une dos nodos arrastrando desde el punto de su derecha.</li>
        <li>Borra lo elegido con la tecla Suprimir.</li>
      </ul>
    </aside>
  )
}

function FormularioNodo({ nodo, flujo, enviar, ia }: { nodo: Nodo; flujo: Flujo; enviar: Dispatch<Accion>; ia: Props['ia'] }) {
  const id = useId()
  const def = TIPOS[nodo.tipo]
  const poner = (clave: string, valor: Valor) => enviar({ tipo: 'cambiar', cambio: (f) => configurar(f, nodo.id, (n) => ({ config: { ...n.config, [clave]: valor } })) })
  const datos: [string, string][] = [['entrada', 'Lo que escribió la persona'], ['anterior', 'Resultado del paso anterior'],
    ...(flujo.conexiones.some((c) => c.hasta === nodo.id && flujo.nodos.some((n) => n.id === c.desde && n.tipo === 'orquestador')) ? [['tarea', 'Tarea que le toca'] as [string, string]] : []),
    ...flujo.nodos.filter((n) => n.id !== nodo.id && n.tipo !== 'fin' && n.tipo !== 'inicio' && n.nombre.trim()).map((n): [string, string] => [n.nombre.trim(), n.nombre])]
  return (
    <>
      <header><Icono tipo={nodo.tipo} /><div><h2>{def.etiqueta}</h2><p>{def.resumen}</p></div></header>
      <CampoNombre nodo={nodo} nodos={flujo.nodos} enviar={enviar} />
      {camposVisibles(nodo).map((c) => <CampoNodo key={c.clave} campo={c} valor={nodo.config[c.clave] ?? c.defecto} poner={(v) => poner(c.clave, v)} datos={datos} />)}
      {def.admiteNotas && (
        <div className="campo aparte">
          <label htmlFor={`${id}-notas`}>Instrucciones para la IA <em>opcional</em></label>
          <textarea id={`${id}-notas`} rows={3} maxLength={4000} value={nodo.notas} aria-describedby={`${id}-ayuda`}
            onChange={(ev) => { const notas = ev.target.value; enviar({ tipo: 'cambiar', cambio: (f) => configurar(f, nodo.id, () => ({ notas })) }) }} />
          <small id={`${id}-ayuda`}>Un cambio que quieras en el código de este nodo.{ia ? '' : ' Necesita una IA conectada al crear el código.'}</small>
        </div>
      )}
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

function CampoNodo({ campo: c, valor, poner, datos }: { campo: Campo; valor: Valor; poner: (v: Valor) => void; datos: [string, string][] }) {
  const id = useId()
  const area = useRef<HTMLTextAreaElement>(null)
  // Un número a medio escribir no entra en el flujo: así siempre se puede guardar.
  const [borrador, setBorrador] = useState<string>()
  const comun = { id, 'aria-describedby': c.ayuda ? `${id}-ayuda` : undefined }
  const insertar = (dato: string) => {
    const { selectionStart: a, selectionEnd: b } = area.current!
    const t = `{{${dato}}}`
    poner(`${String(valor).slice(0, a)}${t}${String(valor).slice(b)}`)
    requestAnimationFrame(() => { area.current?.focus(); area.current?.setSelectionRange(a + t.length, a + t.length) })
  }
  const valido = (t: string) => t.trim() !== '' && Number.isInteger(Number(t)) && Number(t) >= (c.min ?? -Infinity) && Number(t) <= (c.max ?? Infinity)
  const malo = borrador !== undefined && !valido(borrador)
  return (
    <div className="campo">
      <label htmlFor={id}>{c.etiqueta} {c.opcional && <em>opcional</em>}</label>
      {c.tipo === 'opcion' && <select {...comun} value={valor} onChange={(ev) => poner(ev.target.value)}>{c.opciones?.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}
      {c.tipo === 'texto' && <input {...comun} value={valor} maxLength={20_000} autoComplete="off" onChange={(ev) => poner(ev.target.value)} />}
      {(c.tipo === 'parrafo' || c.tipo === 'lista') && <textarea {...comun} ref={area} rows={4} value={valor} maxLength={20_000} onChange={(ev) => poner(ev.target.value)} />}
      {c.tipo === 'numero' && <input {...comun} type="number" min={c.min} max={c.max} value={borrador ?? valor} aria-invalid={malo}
        onChange={(ev) => { setBorrador(ev.target.value); if (valido(ev.target.value)) poner(Number(ev.target.value)) }} onBlur={() => setBorrador(undefined)} />}
      {malo && <small className="error" role="alert">Escribe un número entero entre {c.min} y {c.max}. Se conserva {valor}.</small>}
      {c.ayuda && <small id={`${id}-ayuda`}>{c.ayuda}</small>}
      {c.plantilla && c.tipo === 'parrafo' && (
        <div className="datos" role="group" aria-label={`Insertar un dato en ${c.etiqueta}`}>
          <small>Insertar:</small>
          {datos.map(([dato, texto]) => <button key={dato} type="button" title={`{{${dato}}}`} onClick={() => insertar(dato)}>{texto}</button>)}
        </div>
      )}
    </div>
  )
}
