import { useEffect, useId, useRef, useState, type ClipboardEvent, type Dispatch } from 'react'
import { camposVisibles, MAX_RUTAS, salidasDe, TIPOS, usaIA, type Campo, type Conexion, type Flujo, type Nodo, type Problema, type Salida, type Valor } from '../shared/flujo.ts'
import { borrar, cambiarSalida, configurar, idConexion, nombreMalo, ponerCampo, ponerLista, usarEnTodos, type Accion, type Editor, type Elemento } from './estado.ts'
import type { RastroNodo } from './ejecucion.ts'
import { leerCarpetaAgente, mensajeDe } from './api.ts'
import { Icono } from './iconos.tsx'

type Props = { editor: Editor; enviar: Dispatch<Accion>; ia?: string | null | false; problemas: Problema[]; eleccion: EleccionModelo; alElegir: (e: EleccionModelo, grupo?: string) => void; alEjecutar: () => void; rastro?: RastroNodo }

export type ClaveModelo = 'proveedor' | 'modelo' | 'modeloClaude' | 'modeloCursor' | 'modeloAgy'
export type EleccionModelo = Record<ClaveModelo, string>
export const ELECCION_INICIAL: EleccionModelo = { proveedor: 'cursor', modelo: 'claude-opus-5-6', modeloClaude: 'cuenta', modeloCursor: 'grok-4.7-high', modeloAgy: 'gemini-helium-high' }

const PROVEEDORES: [string, string][] = [['cursor', 'Cursor (tu sesión)'], ['antigravity', 'Antigravity (tu sesión)'], ['claude-code', 'Claude Code (tu suscripción)'], ['anthropic', 'Anthropic'], ['openai', 'OpenAI'], ['google', 'Google']]
const MODELOS_CURSOR: [string, string][] = [['grok-4.7-high', 'Grok 4.7 High'], ['grok-4.7-medium', 'Grok 4.7 Medium'], ['grok-4.7-low', 'Grok 4.7 Low'], ['grok-4.7-xhigh', 'Grok 4.7 Extra High'], ['composer-2.5', 'Composer 2.5'], ['auto', 'El de Cursor'], ['cursor-grok-4.6-high', 'Grok 4.6']]
const MODELOS_AGY: [string, string][] = [['gemini-helium-high', 'Gemini Helium High'], ['gemini-helium-xhigh', 'Gemini Helium Extra High'], ['gemini-helium-medium', 'Gemini Helium Medium'], ['gemini-helium-low', 'Gemini Helium Low'], ['gemini-4-hydrogen-high', 'Gemini 4 Hydrogen High'], ['gemini-4-hydrogen-xhigh', 'Gemini 4 Hydrogen Extra High'], ['gemini-4-hydrogen-medium', 'Gemini 4 Hydrogen Medium'], ['gemini-4-hydrogen-low', 'Gemini 4 Hydrogen Low']]
const MODELOS_CLAUDE: [string, string][] = [['cuenta', 'El de tu cuenta'], ['haiku', 'Haiku'], ['sonnet', 'Sonnet'], ['opus', 'Opus'], ['fable', 'Fable (puede pedir créditos)']]
const MODELOS_ANTHROPIC = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2']

const opcionesDe = (clave: string, respaldo: [string, string][]) => {
  const deTipo = TIPOS.modelo.campos.find((c) => c.clave === clave)?.opciones
  if (!deTipo?.length) return respaldo
  if (clave !== 'proveedor') return deTipo
  const vistos = new Set(deTipo.map(([v]) => v))
  return [...respaldo.filter(([v]) => !vistos.has(v)), ...deTipo]
}
const claveDelModelo = (proveedor: string): Exclude<ClaveModelo, 'proveedor'> =>
  proveedor === 'cursor' ? 'modeloCursor' : proveedor === 'antigravity' ? 'modeloAgy' : proveedor === 'claude-code' ? 'modeloClaude' : 'modelo'
const enTodos = (f: Flujo, clave: ClaveModelo, valor: Valor) => usarEnTodos(f, clave, valor)

const comunDe = (flujo: Flujo, clave: string): string | undefined => {
  const nodos = flujo.nodos.filter(usaIA)
  if (!nodos.length) return undefined
  const v = nodos[0]!.config[clave]
  return nodos.every((n) => n.config[clave] === v) ? (v === undefined ? undefined : String(v)) : undefined
}

/** Lo que se ve en el selector: el de todos los nodos, o la elección pendiente si aún no hay ninguno con IA. */
export function eleccionVisible(flujo: Flujo, pendiente?: EleccionModelo): { hayIA: boolean; mixtoProveedor: boolean; mixtoModelo: boolean; eleccion: EleccionModelo } {
  if (!flujo.nodos.some(usaIA)) return { hayIA: false, mixtoProveedor: false, mixtoModelo: false, eleccion: pendiente ?? ELECCION_INICIAL }
  const proveedor = comunDe(flujo, 'proveedor')
  const eleccion: EleccionModelo = {
    proveedor: proveedor ?? '',
    modelo: comunDe(flujo, 'modelo') ?? ELECCION_INICIAL.modelo,
    modeloClaude: comunDe(flujo, 'modeloClaude') ?? ELECCION_INICIAL.modeloClaude,
    modeloCursor: comunDe(flujo, 'modeloCursor') ?? ELECCION_INICIAL.modeloCursor,
    modeloAgy: comunDe(flujo, 'modeloAgy') ?? ELECCION_INICIAL.modeloAgy,
  }
  const clave = proveedor ? claveDelModelo(proveedor) : undefined
  const mixtoModelo = !!clave && comunDe(flujo, clave) === undefined && flujo.nodos.filter(usaIA).some((n) => n.config[clave] !== undefined)
  return { hayIA: true, mixtoProveedor: proveedor === undefined, mixtoModelo, eleccion }
}

/** Aplica la elección a todos los nodos con IA. Si todavía no hay ninguno, no cambia el flujo. */
export function aplicarEleccion(f: Flujo, e: EleccionModelo): Flujo {
  if (!e.proveedor || !f.nodos.some(usaIA)) return f
  let g = enTodos(f, 'proveedor', e.proveedor)
  const clave = claveDelModelo(e.proveedor)
  const valor = e[clave] || ELECCION_INICIAL[clave]
  return valor ? enTodos(g, clave, valor) : g
}

export function SelectorModelo({ flujo, eleccion, alElegir, compacto }: { flujo: Flujo; eleccion: EleccionModelo; alElegir: (e: EleccionModelo, grupo?: string) => void; compacto?: boolean }) {
  const id = useId()
  const visto = eleccionVisible(flujo, eleccion)
  const { mixtoProveedor, mixtoModelo } = visto
  const actual = visto.eleccion
  const proveedor = mixtoProveedor ? '' : actual.proveedor
  const clave = proveedor ? claveDelModelo(proveedor) : undefined
  const deLista = clave === 'modeloCursor' ? opcionesDe('modeloCursor', MODELOS_CURSOR) : clave === 'modeloAgy' ? opcionesDe('modeloAgy', MODELOS_AGY) : clave === 'modeloClaude' ? opcionesDe('modeloClaude', MODELOS_CLAUDE) : undefined
  const poner = (cambio: Partial<EleccionModelo>, grupo?: string) => alElegir({ ...actual, ...cambio }, grupo)
  return (
    <div className={compacto ? 'modelo-barra' : 'modelo-todos'} role="group" aria-labelledby={`${id}-titulo`}>
      {compacto
        ? <span className="modelo-barra-titulo" id={`${id}-titulo`}>Modelo para ejecutar, Crear y Dibujar con IA</span>
        : <h3 id={`${id}-titulo`}>Modelo de todos los nodos</h3>}
      <label className={compacto ? 'modelo-barra-campo' : 'campo'} htmlFor={`${id}-proveedor`}>
        {!compacto && 'Proveedor'}
        <select id={`${id}-proveedor`} aria-label="Proveedor" title="Proveedor" value={proveedor} onChange={(ev) => poner({ proveedor: ev.target.value })}>
          {mixtoProveedor && <option value="" disabled>Varios</option>}
          {opcionesDe('proveedor', PROVEEDORES).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select>
      </label>
      {clave && deLista && (
        <label className={compacto ? 'modelo-barra-campo' : 'campo'} htmlFor={`${id}-modelo`}>
          {!compacto && 'Modelo'}
          <select id={`${id}-modelo`} aria-label="Modelo" title="Modelo" value={mixtoModelo ? '' : actual[clave]} onChange={(ev) => poner({ [clave]: ev.target.value })}>
            {mixtoModelo && <option value="" disabled>Varios</option>}
            {deLista.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </label>
      )}
      {clave === 'modelo' && (
        <label className={compacto ? 'modelo-barra-campo' : 'campo'} htmlFor={`${id}-modelo`}>
          {!compacto && 'Modelo'}
          <input id={`${id}-modelo`} aria-label="Modelo" title="Modelo" list={proveedor === 'anthropic' ? (compacto ? 'modelos-anthropic-barra' : 'modelos-anthropic') : undefined} value={mixtoModelo ? '' : actual.modelo} placeholder={mixtoModelo ? 'Varios' : 'Escribe el identificador'} autoComplete="off"
            onChange={(ev) => poner({ modelo: ev.target.value }, 'modelo de todos')} />
        </label>
      )}
      {!compacto && proveedor && clave === 'modelo' && <small>Este proveedor necesita una clave de pago.</small>}
      {!compacto && <small>Cambia todos los nodos con IA. Para usar otro en uno solo, elígelo en ese nodo. También vale para «Crear y ejecutar» y «Dibujar con IA».</small>}
      {compacto && <small className="modelo-barra-ayuda">Vale para cada nodo con IA, para «Crear y ejecutar» y para «Dibujar con IA».</small>}
      {compacto && proveedor === 'anthropic' && <datalist id="modelos-anthropic-barra">{MODELOS_ANTHROPIC.map((m) => <option key={m} value={m} />)}</datalist>}
    </div>
  )
}

/** Cada problema lleva a su nodo, si lo tiene. */
export function ListaProblemas({ problemas, ir }: { problemas: Problema[]; ir: (id: string) => void }) {
  return (
    <ul className="problemas">
      {problemas.map(({ nodo, mensaje }, i) => <li key={i}>{nodo ? <button type="button" onClick={() => ir(nodo)}>{mensaje}</button> : mensaje}</li>)}
    </ul>
  )
}

export function Panel({ editor: { flujo, seleccion }, enviar, problemas, eleccion, alElegir, alEjecutar, rastro }: Props) {
  const nodo = seleccion.length === 1 ? flujo.nodos.find((n) => n.id === seleccion[0]) : undefined
  const conexion = seleccion.length === 1 ? flujo.conexiones.find((c) => c.id === seleccion[0]) : undefined
  const eliminar = (texto: string) => <button type="button" className="peligro" onClick={() => enviar({ tipo: 'cambiar', cambio: (f) => borrar(f, seleccion) })}>{texto}</button>

  const sugerencias = <datalist id="modelos-anthropic">{MODELOS_ANTHROPIC.map((m) => <option key={m} value={m} />)}</datalist>

  if (nodo) return <aside className="panel nokey" aria-label="Configurar el nodo"><FormularioNodo key={nodo.id} nodo={nodo} flujo={flujo} enviar={enviar} problemas={problemas.filter((p) => p.nodo === nodo.id)} alEjecutar={alEjecutar} />{rastro && <div className="campo"><strong>En esta ejecución</strong><p>{rastro.accion}{rastro.estado === 'falla' ? ' → falló' : ''}</p>{rastro.estado !== 'falla' && rastro.resultado !== undefined && <p className="tenue">{rastro.resultado || '(vacío)'}</p>}</div>}{eliminar('Borrar nodo')}{sugerencias}</aside>
  if (conexion) return <aside className="panel nokey" aria-label="Conexión"><FormularioConexion conexion={conexion} flujo={flujo} enviar={enviar} />{eliminar('Borrar conexión')}</aside>
  if (seleccion.length) return <aside className="panel nokey" aria-label="Selección"><h2>{seleccion.length} elementos elegidos</h2>{eliminar('Borrar los elegidos')}</aside>
  return (
    <aside className="panel nokey" aria-label="Ajustes del flujo">
      <h2>Ajustes del flujo</h2>
      <h3>{problemas.length ? 'Qué falta' : 'El flujo está completo'}</h3>
      {problemas.length ? <ListaProblemas problemas={problemas} ir={(id) => enviar({ tipo: 'ir', id })} /> : <p>Ya puedes ejecutarlo.</p>}
      <SelectorModelo flujo={flujo} eleccion={eleccion} alElegir={alElegir} />
      <p className="tenue">El mismo modelo se elige también arriba, en la barra. Cada nodo puede usar otro.</p>
      <CampoVueltas vueltas={flujo.vueltas ?? 15} enviar={enviar} />
      <label className="casilla">
        <input type="checkbox" checked={flujo.langsmith} onChange={(ev) => { const langsmith = ev.target.checked; enviar({ tipo: 'cambiar', cambio: (f) => ({ ...f, langsmith }) }) }} />
        <span><strong>Registrar ejecuciones en LangSmith</strong><small>Envía los textos de cada ejecución a un servicio externo. Es opcional.</small></span>
      </label>
      {sugerencias}
    </aside>
  )
}

function CarpetaAgente({ nodo, enviar }: { nodo: Nodo; enviar: Dispatch<Accion> }) {
  const id = useId()
  const [error, setError] = useState('')
  const valor = String(nodo.config.agente ?? '')
  const poner = (agente: string, escribiendo?: boolean) => enviar({ tipo: 'cambiar', cambio: (f) => ponerCampo(f, nodo.id, 'agente', agente), grupo: escribiendo ? `${nodo.id} agente` : undefined })
  const elegir = async () => {
    setError('')
    try {
      const r = await leerCarpetaAgente()
      if (!r.carpeta) return
      poner(r.carpeta)
    } catch (e) { setError(mensajeDe(e)) }
  }
  return (
    <div className="campo">
      <label htmlFor={id}>Carpeta o enlace del agente <em>opcional</em></label>
      <div className="origen-agente">
        <input id={id} value={valor} placeholder="Ruta de la carpeta o enlace https://" autoComplete="off" aria-describedby={`${id}-ayuda`}
          onChange={(ev) => poner(ev.target.value, true)} />
        <button type="button" onClick={() => void elegir()}>Elegir</button>
      </div>
      <small id={`${id}-ayuda`}>Dónde están sus instrucciones y skills: una carpeta de este equipo o un enlace.</small>
      {error && <small className="error" role="alert">{error}</small>}
    </div>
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

/** Las instrucciones se pueden escribir en los nodos que las admiten. */
function Instrucciones({ nodo, enviar }: { nodo: Nodo; enviar: Dispatch<Accion> }) {
  const id = useId()
  if (!TIPOS[nodo.tipo].admiteNotas) return null
  return (
    <div className="campo aparte">
      <label htmlFor={`${id}-notas`}>Instrucciones para la IA <em>opcional</em></label>
      <textarea id={`${id}-notas`} rows={3} maxLength={4000} value={nodo.notas} aria-describedby={`${id}-ayuda`}
        onChange={(ev) => { const notas = ev.target.value; enviar({ tipo: 'cambiar', cambio: (f) => configurar(f, nodo.id, () => ({ notas })), grupo: `${nodo.id} notas` }) }} />
      <small id={`${id}-ayuda`}>Pide un detalle que el dibujo no cubre. No cambia los permisos ni las aprobaciones.</small>
    </div>
  )
}

function FormularioNodo({ nodo, flujo, enviar, problemas, alEjecutar }: { nodo: Nodo; flujo: Flujo; enviar: Dispatch<Accion>; problemas: Problema[]; alEjecutar: () => void }) {
  const def = TIPOS[nodo.tipo]
  const deOrquestador = flujo.conexiones.some((c) => c.hasta === nodo.id && flujo.nodos.some((n) => n.id === c.desde && n.tipo === 'orquestador'))
  const datos: [string, string][] = [...(deOrquestador ? [['tarea', 'Tarea que le toca'] as [string, string]] : []), ['entrada', 'Lo que escribió la persona'], ['anterior', 'Resultado del paso anterior'],
    ...flujo.nodos.filter((n) => n.id !== nodo.id && n.tipo !== 'fin' && n.tipo !== 'inicio' && n.nombre.trim()).map((n): [string, string] => [n.nombre.trim(), n.nombre])]
  return (
    <>
      <header><Icono tipo={nodo.tipo} /><div><h2>{def.etiqueta}</h2><p>{def.resumen}</p></div></header>
      {problemas.length > 0 && <div className="pendiente-nodo"><strong>Qué falta aquí</strong><ul>{problemas.map((p, i) => <li key={i}>{p.mensaje}</li>)}</ul></div>}
      <CampoNombre nodo={nodo} nodos={flujo.nodos} enviar={enviar} />
      {nodo.tipo === 'inicio' && <button type="button" className="principal" onClick={alEjecutar}>Ejecutar</button>}
      {nodo.tipo !== 'inicio' && camposVisibles(nodo).filter((c) => c.clave !== 'agente').map((c) => c.tipo === 'lista'
        ? <CampoLista key={c.clave} campo={c} rutas={nodo.tipo === 'rutas'} valor={String(nodo.config[c.clave])} poner={(elementos, escribiendo) => enviar({ tipo: 'cambiar', cambio: (f) => ponerLista(f, nodo.id, c.clave, elementos), grupo: escribiendo ? `${nodo.id} ${c.clave}` : undefined })} />
        : <CampoNodo key={c.clave} campo={c} sugerencias={c.clave === 'modelo' && nodo.config.proveedor === 'anthropic' ? 'modelos-anthropic' : undefined} valor={nodo.config[c.clave] ?? c.defecto} poner={(v, escribiendo) => enviar({ tipo: 'cambiar', cambio: (f) => ponerCampo(f, nodo.id, c.clave, v), grupo: escribiendo ? `${nodo.id} ${c.clave}` : undefined })} datos={datos} />)}
      {nodo.tipo === 'modelo' && <CarpetaAgente nodo={nodo} enviar={enviar} />}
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

function CampoVueltas({ vueltas, enviar }: { vueltas: number; enviar: Dispatch<Accion> }) {
  const id = useId()
  const [borrador, setBorrador] = useState<string>()
  const valido = (t: string) => t.trim() !== '' && Number.isInteger(Number(t)) && Number(t) >= 1 && Number(t) <= 50
  const malo = borrador !== undefined && !valido(borrador)
  return (
    <label className="campo" htmlFor={id}>
      Vueltas como máximo
      <input id={id} type="number" min={1} max={50} value={borrador ?? vueltas} aria-invalid={malo}
        onChange={(ev) => { setBorrador(ev.target.value); if (valido(ev.target.value)) enviar({ tipo: 'cambiar', cambio: (f) => ({ ...f, vueltas: Number(ev.target.value) }) }) }}
        onBlur={() => setBorrador(undefined)} />
      {malo && <small className="error" role="alert">Escribe un número entero entre 1 y 50. Se conserva {vueltas}.</small>}
      <small>Si un bucle da más vueltas que esto, el flujo se detiene. Por defecto son 15.</small>
    </label>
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
      {c.tipo === 'numero' && c.deslizador && <div className="deslizador"><input {...comun} type="range" min={c.min} max={c.max} step={1} value={Number(valor)} onChange={(ev) => poner(Number(ev.target.value))} /><output htmlFor={id}>{valor}</output></div>}
      {c.tipo === 'numero' && !c.deslizador && <input {...comun} type="number" min={c.min} max={c.max} value={borrador ?? valor} aria-invalid={malo}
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
