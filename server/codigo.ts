// Convierte un flujo revisado en los archivos de un proyecto LangGraph.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { analizarCaminos, Aviso, limitePasos, revisarFlujo, salidasDe, separarRutas, topeVueltas, traducirReferencias, nombreArchivo, REFERENCIA, usaIA, type Flujo, type Nodo } from '../shared/flujo.ts'
import { PEDIDOS, type Formato } from '../shared/salida.ts'
import { leerOrigen, MAX_ORIGENES, separarOrigenes, usaDrive } from '../shared/origenes.ts'

export const RAIZ = path.resolve(import.meta.dirname, '..')
const VERSIONES = JSON.parse(readFileSync(path.join(RAIZ, 'package.json'), 'utf8')).dependencies as Record<string, string>

export const PROVEEDORES = {
  'claude-code': { clase: 'ChatClaudeCode', paquete: '', clave: '' },
  cursor: { clase: 'ChatCursor', paquete: '', clave: '' },
  antigravity: { clase: 'ChatAntigravity', paquete: '', clave: '' },
  anthropic: { clase: 'ChatAnthropic', paquete: '@langchain/anthropic', clave: 'ANTHROPIC_API_KEY' },
  openai: { clase: 'ChatOpenAI', paquete: '@langchain/openai', clave: 'OPENAI_API_KEY' },
  google: { clase: 'ChatGoogleGenerativeAI', paquete: '@langchain/google-genai', clave: 'GOOGLE_API_KEY' },
} as const
type Proveedor = keyof typeof PROVEEDORES

/** El nombre de un nodo en el código: su función, su sitio en el grafo y su resultado. El prefijo evita choques con nombres de LangGraph o de JavaScript. */
export const nombreFuncion = (id: string) => `paso_${id}`
const comentario = (t: string) => t.replace(/[\r\n\u2028\u2029]+/g, ' ')
const origenesDe = (n: Nodo) => (n.tipo === 'documentos' ? separarOrigenes(String(n.config.origen)) : [])
/** Un texto literal en el README: no puede cerrar las comillas invertidas ni empezar otra línea. */
export const literal = (t: string) => `\`${t.replace(/[`\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')}\``

function modelo(n: Nodo): string {
  const proveedor = n.config.proveedor as Proveedor
  const { clase, paquete } = PROVEEDORES[proveedor]
  if (proveedor === 'claude-code') return `new ${clase}(${n.config.modeloClaude === 'cuenta' ? '' : JSON.stringify(n.config.modeloClaude)})`
  if (proveedor === 'cursor') return `new ${clase}(${JSON.stringify(n.config.modeloCursor)})`
  if (proveedor === 'antigravity') return `new ${clase}(${JSON.stringify(n.config.modeloAgy)})`
  if (!paquete) return `new ${clase}()`
  return `new ${clase}({ model: ${JSON.stringify(n.config.modelo)}${proveedor === 'anthropic' ? ', maxTokens: 16000' : ''} })`
}

/** Los nodos a los que va una salida, siempre en el mismo orden. */
const destinosDe = (f: Flujo, id: string, salida: string) => f.conexiones.filter((c) => c.desde === id && c.salida === salida).map((c) => c.hasta)

/** Lo que se añade a un nodo con IA para que su respuesta tenga la forma que espera el Fin donde acaba. Si acaba en varios distintos, nada. */
function pedidoDe(n: Nodo, f: Flujo): string {
  const formatos = f.nodos.filter((x) => x.tipo === 'fin').flatMap((fin) => {
    const usadas = [...String(fin.config.resultado).matchAll(REFERENCIA)].map(([, r]) => r!.trim().toLocaleLowerCase('es'))
    const visto = new Set([fin.id])
    // Las decisiones no cambian el texto: el que llega al Fin es el del nodo que hay antes de ellas.
    if (usadas.includes('anterior')) for (const id of visto) {
      if (id !== fin.id && !['condicion', 'rutas', 'aprobacion', 'evaluador'].includes(f.nodos.find((x) => x.id === id)!.tipo)) continue
      for (const c of f.conexiones) if (c.hasta === id) visto.add(c.desde)
    }
    return visto.has(n.id) || usadas.includes(n.nombre.toLocaleLowerCase('es')) ? [fin.config.formato as Formato] : []
  })
  const [formato] = formatos
  return !formato || formato === 'texto' || formatos.some((x) => x !== formato) ? '' : PEDIDOS[formato]
}

/** El grupo de navegadores es uno para todo el flujo: vale el máximo que pidió cualquier nodo web. */
const cuantosNavegadores = (f: Flujo) => Math.min(10, Math.max(1, ...f.nodos.filter((n) => n.tipo === 'herramienta' && n.config.servicio === 'web').map((n) => Number(n.config.navegadores) || 1)))

/** El texto de la traza del editor para este nodo. */
function accionDe(n: Nodo): string {
  switch (n.tipo) {
    case 'inicio': return 'Recibe el texto de partida'
    case 'prompt': return 'Prepara un texto con los datos del flujo'
    case 'modelo': return 'Pide una respuesta al modelo'
    case 'documentos': {
      const cuantos = origenesDe(n).length
      return cuantos === 1 ? 'Busca en 1 origen' : `Busca en ${cuantos} orígenes`
    }
    case 'herramienta': return n.config.servicio === 'web' ? 'Usa el navegador para abrir páginas' : n.config.servicio === 'gmail' ? 'Usa Gmail' : 'Usa Google Drive'
    case 'condicion': return 'Revisa el texto y elige Sí o No'
    case 'rutas': return 'Elige uno de los caminos'
    case 'evaluador': return 'Revisa si el texto cumple el criterio'
    case 'orquestador': return 'Divide el trabajo en tareas'
    case 'unir': return 'Junta los resultados de los caminos'
    case 'aprobacion': return 'Espera tu aprobación'
    case 'fin': return 'Entrega el resultado'
  }
}

/** El código de un nodo. Cada nodo es una función que recibe el estado y devuelve lo que cambia. */
export function funcionDe(n: Nodo, f: Flujo): string {
  const nodos = f.nodos.map((x) => ({ ...x, id: nombreFuncion(x.id) }))
  const plantilla = (clave: string, mas = '') => `rellenar(${JSON.stringify([traducirReferencias(String(n.config[clave]), nodos), mas].filter((t) => t.trim()).join('\n\n'))}, estado)`
  const id = JSON.stringify(nombreFuncion(n.id))
  const conConfig = n.tipo === 'herramienta'
  const cuerpo = ((): string => {
    switch (n.tipo) {
      case 'inicio': return `return contenido(${id}, estado.entrada)`
      case 'prompt': return `return contenido(${id}, ${plantilla('texto')})`
      case 'fin': return `return contenido(${id}, ${plantilla('resultado')})`
      case 'modelo': return `return contenido(${id}, await preguntar(${modelo(n)}, ${plantilla('sistema', pedidoDe(n, f))}, ${plantilla('mensaje')}${String(n.config.agente ?? '').trim() ? `, ${JSON.stringify(String(n.config.agente).trim())}` : ''}))`
      case 'documentos': return `return contenido(${id}, await buscarDocumentos(${JSON.stringify(origenesDe(n))}, ${plantilla('consulta')}, ${n.config.maximo}${usaDrive(origenesDe(n)) ? ', leerDrive' : ''}))`
      case 'aprobacion': return `return decision(${id}, pedirAprobacion(${JSON.stringify(n.nombre)}, ${plantilla('mensaje')}))`
      case 'herramienta': {
        const herramientas = n.config.servicio === 'web' ? `await navegador(${JSON.stringify(n.config.permisoWeb)}, ${cuantosNavegadores(f)})` : `${n.config.servicio}(${JSON.stringify(n.config.permiso)})`
        return n.config.servicio === 'web'
          ? `const herramientas = ${herramientas}\n  try {\n    return contenido(${id}, await usarHerramientas(${modelo(n)}, herramientas, ${plantilla('instruccion', pedidoDe(n, f))}, config))\n  } finally {\n    soltarNavegador(herramientas)\n  }`
          : `const herramientas = ${herramientas}\n  return contenido(${id}, await usarHerramientas(${modelo(n)}, herramientas, ${plantilla('instruccion', pedidoDe(n, f))}, config))`
      }
      case 'unir': return `return contenido(${id}, ${plantilla('texto')})`
      case 'rutas': return `const rutas = ${JSON.stringify(separarRutas(String(n.config.rutas)))}\n  return eleccion(${id}, rutas, await elegir(${modelo(n)}, rutas, ${JSON.stringify(n.config.criterio)}, ${plantilla('texto')}))`
      case 'evaluador': return `const texto = ${plantilla('texto')}\n  return evaluacion(${id}, ${JSON.stringify(n.nombre)}, ${n.config.intentos}, estado, texto, await evaluar(${modelo(n)}, ${plantilla('criterio')}, texto))`
      case 'orquestador': {
        const trabajadores = destinosDe(f, n.id, 'salida').map((d) => f.nodos.find((x) => x.id === d)!.nombre)
        return `const trabajadores = ${JSON.stringify(trabajadores)}\n  return reparto(${id}, trabajadores, await repartir(${modelo(n)}, trabajadores, ${n.config.maximo}, ${plantilla('objetivo')}))`
      }
      case 'condicion': {
        const valor = JSON.stringify(String(n.config.valor).trim().toLowerCase())
        const prueba = {
          contiene: `texto.toLowerCase().includes(${valor})`,
          igual: `texto.trim().toLowerCase() === ${valor}`,
          vacio: `!texto.trim()`,
          ia: `await decidir(${n.config.regla === 'ia' ? modelo(n) : ''}, ${JSON.stringify(n.config.pregunta)}, texto)`,
        }[String(n.config.regla)]
        return `const texto = ${plantilla('texto')}\n  return decision(${id}, ${prueba})`
      }
    }
  })()
  return `async function ${nombreFuncion(n.id)}(estado: EstadoFlujo${conConfig ? ', config: LangGraphRunnableConfig' : ''}) {\n  ${cuerpo}\n}`
}

/** `propias` sustituye la función de los nodos que la IA ha adaptado. El resto del archivo no depende de la IA. */
export function crearGrafo(f: Flujo, propias: Record<string, string> = {}): string {
  const hay = (...tipos: Nodo['tipo'][]) => f.nodos.some((n) => tipos.includes(n.tipo))
  const servicios = new Set(f.nodos.filter((n) => n.tipo === 'herramienta').map((n) => n.config.servicio))
  const proveedores = new Set(f.nodos.filter(usaIA).map((n) => n.config.proveedor as Proveedor))
  const deModelo = [
    ...(f.nodos.some((n) => n.tipo === 'condicion' && n.config.regla === 'ia') ? ['decidir'] : []), ...(hay('rutas') ? ['elegir'] : []),
    ...(hay('evaluador') ? ['evaluar'] : []), ...(hay('modelo') ? ['preguntar'] : []), ...(hay('orquestador') ? ['repartir'] : []),
  ]
  const deEstado = [
    'contenido', ...(hay('condicion', 'aprobacion') ? ['decision'] : []), ...(hay('rutas') ? ['eleccion'] : []), 'empezar', 'Estado', ...(hay('evaluador') ? ['evaluacion'] : []),
    'rellenar', ...(hay('orquestador') ? ['reparto'] : []), 'trazar', 'type EstadoFlujo',
  ]
  const inicio = f.nodos.find((n) => n.tipo === 'inicio')!
  const s = JSON.stringify
  const paso = (id: string) => s(nombreFuncion(id))
  const importa = [
    ...(proveedores.has('anthropic') ? [`import { ChatAnthropic } from '@langchain/anthropic'`] : []),
    ...(proveedores.has('google') ? [`import { ChatGoogleGenerativeAI } from '@langchain/google-genai'`] : []),
    `import { START, StateGraph${servicios.size ? ', type LangGraphRunnableConfig' : ''} } from '@langchain/langgraph'`,
    ...(proveedores.has('openai') ? [`import { ChatOpenAI } from '@langchain/openai'`] : []),
    ...(hay('aprobacion') ? [`import { pedirAprobacion } from './lib/aprobacion.ts'`] : []),
    ...(proveedores.has('antigravity') ? [`import { ChatAntigravity } from './lib/chat-antigravity.ts'`] : []),
    ...(proveedores.has('claude-code') ? [`import { ChatClaudeCode } from './lib/claude.ts'`] : []),
    ...(proveedores.has('cursor') ? [`import { ChatCursor } from './lib/chat-cursor.ts'`] : []),
    ...(hay('documentos') ? [`import { buscarDocumentos } from './lib/documentos.ts'`] : []),
    ...(usaDrive(f.nodos.flatMap(origenesDe)) ? [`import { leerDrive } from './lib/documentos-drive.ts'`] : []),
    ...(servicios.has('drive') ? [`import { drive } from './lib/drive.ts'`] : []),
    `import { ${deEstado.join(', ')} } from './lib/estado.ts'`,
    ...(servicios.has('gmail') ? [`import { gmail } from './lib/gmail.ts'`] : []),
    ...(servicios.size ? [`import { usarHerramientas } from './lib/herramienta.ts'`] : []),
    ...(deModelo.length ? [`import { ${deModelo.join(', ')} } from './lib/modelo.ts'`] : []),
    `import { DiscoSaver } from './lib/disco.ts'`,
    ...(servicios.has('web') ? [`import { abrirNavegadores, cerrarNavegador, navegador, soltarNavegador } from './lib/navegador.ts'`] : []),
    `import type { Formato } from './lib/formatos.ts'`,
  ]
  const lista = (ids: Iterable<string>) => `[${[...new Set(ids)].map(paso).join(', ')}]`
  const { esperas } = analizarCaminos(f)
  // El Evaluador ya tiene su propio tope en su salida «no». MAX_VUELTAS corta cualquier otro ciclo de Condición, Rutas o Aprobación.
  const tipos = new Map(f.nodos.map((n) => [n.id, n.tipo]))
  const siguientes = (id: string) => f.conexiones.filter((c) => c.desde === id && !(tipos.get(id) === 'evaluador' && c.salida === 'no')).map((c) => c.hasta)
  const puedeVolver = (id: string) => {
    const visto = new Set<string>()
    const pila = siguientes(id)
    while (pila.length) {
      const x = pila.pop()!
      if (x === id) return true
      if (visto.has(x)) continue
      visto.add(x)
      pila.push(...siguientes(x))
    }
    return false
  }
  const ciclos = f.nodos.filter((n) => ['condicion', 'rutas', 'aprobacion'].includes(n.tipo) && puedeVolver(n.id)).map((n) => nombreFuncion(n.id))
  const uniones = f.nodos.map((n) => {
    const salidas = salidasDe(n).map(([salida]) => [salida, destinosDe(f, n.id, salida)] as const)
    // Un nodo Unir puede volver a sí mismo: así espera a los caminos que faltan.
    const ends = [...(n.tipo === 'unir' ? [n.id] : []), ...salidas.flatMap(([, d]) => d)]
    return `  .addNode(${paso(n.id)}, conectar(${paso(n.id)}, ${s(n.nombre)}, ${nombreFuncion(n.id)}, {${salidas.map(([salida, d]) => ` ${salida}: ${lista(d)}`).join(',')} }), { ends: ${lista(ends)} })`
  })
  // El texto fijo antes de cada nombre impide que uno como «@ts-nocheck» sea una orden para TypeScript.
  return `// Flujo: ${comentario(f.nombre)}
// Creado por FlowSketch a partir del dibujo. Si lo editas, FlowSketch te avisará antes de reemplazarlo.
${importa.join('\n')}
export const PREGUNTA = ${s(inicio.config.pregunta)}
/** Qué tipo de resultado entrega cada nodo Fin. */
export const FORMATOS: Record<string, Formato> = {${f.nodos.filter((n) => n.tipo === 'fin').map((n) => ` ${nombreFuncion(n.id)}: ${s(n.config.formato)}`).join(',')} }
// Si da más pasos, se supone que da vueltas sin fin.
export const MAX_PASOS = ${limitePasos(f)}
/** Cuántas veces puede ejecutarse un nodo Condición, Rutas o Aprobación que está en un ciclo sin Evaluador. */
export const MAX_VUELTAS = ${topeVueltas(f)}
export const preparar = async (): Promise<void> => {${servicios.has('web') ? ` await abrirNavegadores(${cuantosNavegadores(f)}) ` : ''}}

${f.nodos.map((n) => `// Nodo: ${comentario(n.nombre)}\n${Object.hasOwn(propias, n.id) ? propias[n.id] : funcionDe(n, f)}`).join('\n\n')}

// Para cada nodo Unir, los nodos donde puede haber un camino que todavía va a llegar.
const conectar = trazar({${[...esperas].map(([id, e]) => ` ${nombreFuncion(id)}: ${lista(e)}`).join(',')} }, { ciclos: ${JSON.stringify(ciclos)}, maxVueltas: MAX_VUELTAS, acciones: {${f.nodos.map((n) => ` ${nombreFuncion(n.id)}: ${JSON.stringify(accionDe(n))}`).join(',')} } })

export const grafo = new StateGraph(Estado)
${uniones.join('\n')}
  .addConditionalEdges(START, empezar(${paso(inicio.id)}), [${paso(inicio.id)}])
  .compile({ checkpointer: new DiscoSaver() })

export const cerrar = async (): Promise<void> => {${servicios.has('web') ? ' await cerrarNavegador() ' : ''}}
`
}

const ALCANCES: Record<string, Record<string, string[]>> = {
  gmail: { leer: ['gmail.readonly'], crear: ['gmail.readonly', 'gmail.compose'], todo: ['gmail.modify'] },
  drive: { leer: ['drive.readonly'], crear: ['drive.readonly', 'drive.file'], todo: ['drive'] },
}

export function crearProyecto(f: Flujo, propias: Record<string, string> = {}): Record<string, string> {
  const problemas = revisarFlujo(f)
  if (problemas.length) throw new Aviso(problemas[0]!.mensaje)
  const herramientas = f.nodos.filter((n) => n.tipo === 'herramienta')
  const servicios = new Set(herramientas.map((n) => String(n.config.servicio)))
  const documentos = f.nodos.filter((n) => n.tipo === 'documentos')
  const muchos = documentos.find((n) => origenesDe(n).length > MAX_ORIGENES)
  if (muchos) throw new Aviso(`«${muchos.nombre}» tiene demasiadas carpetas y enlaces (máximo ${MAX_ORIGENES}).`)
  const origenes = [...new Set(documentos.flatMap(origenesDe))]
  const documentosDrive = usaDrive(origenes)
  const usaGoogle = servicios.has('gmail') || servicios.has('drive') || documentosDrive
  const proveedores = new Set(f.nodos.filter(usaIA).map((n) => n.config.proveedor as Proveedor))

  const libs = ['aprobacion', 'disco', 'estado', 'salida', ...(proveedores.size ? ['modelo', 'agente'] : []), ...(proveedores.has('claude-code') ? ['claude'] : []), ...(documentos.length ? ['documentos'] : []), ...(documentosDrive ? ['documentos-drive'] : []), ...(documentos.length || servicios.has('web') ? ['direcciones'] : []),
    ...(documentos.length || servicios.has('drive') ? ['pdf'] : []), ...(documentos.length ? ['office'] : []), ...(documentos.length || servicios.has('gmail') ? ['html'] : []), ...(servicios.size ? ['herramienta'] : []),
    ...(usaGoogle ? ['google'] : []), ...(servicios.has('gmail') ? ['gmail'] : []), ...(servicios.has('drive') ? ['drive'] : []), ...(servicios.has('web') ? ['navegador'] : [])]
  const base = (r: string) => readFileSync(path.join(RAIZ, 'template', r), 'utf8').replaceAll('\r\n', '\n')

  const deps = ['@langchain/core', '@langchain/langgraph', ...[...proveedores].map((p) => PROVEEDORES[p].paquete).filter(Boolean), ...(servicios.size ? ['langchain', 'zod'] : []),
    ...(documentos.length || servicios.has('drive') ? ['unpdf'] : []), ...(usaGoogle ? ['google-auth-library'] : []), ...(servicios.has('web') ? ['@langchain/mcp-adapters'] : [])]
  const slug = nombreArchivo(f.nombre)
  const paquete = {
    name: slug, version: '0.1.0', private: true, type: 'module', engines: { node: '>=22.18' },
    scripts: {
      start: 'node --env-file-if-exists=.env src/index.ts',
      ...(usaGoogle ? { google: 'node --env-file-if-exists=.env src/google-login.ts' } : {}),
      typecheck: 'tsc -p tsconfig.json',
    },
    dependencies: { ...Object.fromEntries(deps.sort().map((d) => [d, VERSIONES[d]])), ...(servicios.has('web') ? { '@playwright/mcp': VERSIONES['@playwright/mcp'] } : {}) },
    devDependencies: { '@types/node': VERSIONES['@types/node'], typescript: VERSIONES.typescript },
  }
  const claves = [...proveedores].map((p) => PROVEEDORES[p].clave).filter(Boolean)
  const env = [
    ...claves.map((k) => `${k}=`),
    ...(usaGoogle ? ['', '# Cliente OAuth de tipo «App de escritorio», creado en Google Cloud', 'GOOGLE_CLIENT_ID=', 'GOOGLE_CLIENT_SECRET='] : []),
    '', '# LangSmith guarda cada ejecución, con sus textos, en un servicio externo',
    `LANGSMITH_TRACING=${f.langsmith}`, ...(f.langsmith ? ['LANGSMITH_API_KEY=', `LANGSMITH_PROJECT=${slug}`] : []),
  ].join('\n').trimStart()
  const apis = [servicios.has('gmail') && 'Gmail API', (servicios.has('drive') || documentosDrive) && 'Google Drive API'].filter(Boolean).join(' y ')
  const esDelProyecto = (o: string) => { const r = leerOrigen(o); return typeof r !== 'string' && r.tipo === 'carpeta' && !r.absoluta }
  const enProyecto = origenes.filter(esDelProyecto)
  const deFuera = origenes.filter((o) => !esDelProyecto(o))
  const pasos = [
    'Instala lo necesario: `npm install`', ...(claves.length || usaGoogle || f.langsmith ? ['Copia `.env.example` como `.env` y completa las claves.'] : []),
    ...(proveedores.has('claude-code') ? ['Ten Claude Code instalado y con tu sesión iniciada: ejecuta `claude` una vez para comprobarlo. El flujo usa tu suscripción, para tu uso personal; para dar servicio a otras personas, elige un proveedor con clave.'] : []),
    ...(proveedores.has('cursor') ? ['Ten Cursor instalado y con tu sesión iniciada. El flujo usa tu sesión local, sin clave de pago.'] : []),
    ...(proveedores.has('antigravity') ? ['Ten Antigravity instalado y con tu sesión iniciada. El flujo usa tu sesión local, sin clave de pago.'] : []),
    ...(enProyecto.length ? [`Pon tus documentos (PDF, Word, PowerPoint, Markdown, textos o CSV) en ${enProyecto.map(literal).join(' y ')}.`] : []),
    ...(deFuera.length ? [`El flujo también lee ${deFuera.map(literal).join(' y ')}. Comprueba que quieres que lo haga.`] : []),
    ...(usaGoogle ? [`En Google Cloud, crea un proyecto, activa ${apis}, configura la pantalla de consentimiento y crea un cliente OAuth de tipo «App de escritorio». Pon sus datos en \`.env\`. [Guía paso a paso](https://github.com/DevDaniel12/agentic-flowsketch/blob/main/docs/google.md)`, 'Conecta tu cuenta: `npm run google`'] : []),
    ...(servicios.has('web') ? ['Ten Google Chrome instalado.'] : []),
    'Ejecuta el flujo: `npm start`',
  ]
  const alcances = [...new Set([...herramientas.flatMap((n) => ALCANCES[String(n.config.servicio)]?.[String(n.config.permiso)] ?? []), ...(documentosDrive ? ALCANCES.drive!.leer! : [])])]

  return {
    'package.json': `${JSON.stringify(paquete, null, 2)}\n`,
    'tsconfig.json': base('tsconfig.json'),
    '.gitignore': 'node_modules/\n.env\n.env.*\n!.env.example\n.credenciales/\n.ejecucion/\n.indice/\n.respaldo/\nresultados/\n',
    '.env.example': `${env}\n`,
    'README.md': `# ${comentario(f.nombre)}\n\nProyecto LangGraph creado con FlowSketch. Necesita Node.js 22.18 o posterior.\n\n${pasos.map((p, i) => `${i + 1}. ${p}`).join('\n')}\n\nEl flujo está en \`src/grafo.ts\`.${servicios.size ? ' Enviar, modificar, borrar, pulsar y escribir siempre te piden aprobación.' : ''}\n`,
    'src/index.ts': base('src/index.ts'),
    'src/editor.ts': base('src/editor.ts'),
    'src/lib/formatos.ts': base('../shared/salida.ts'),
    'src/grafo.ts': crearGrafo(f, propias),
    ...Object.fromEntries(libs.map((l) => [`src/lib/${l}.ts`, base(`src/lib/${l}.ts`).replace("'../../../shared/salida.ts'", "'./formatos.ts'").replace("'../../../shared/", "'./")])),
    ...(proveedores.has('claude-code') ? { 'src/lib/claude-code.ts': base('../shared/claude-code.ts') } : {}),
    ...(proveedores.has('cursor') ? {
      'src/lib/chat-cursor.ts': base('src/lib/cursor.ts').replace("'../../../shared/salida.ts'", "'./formatos.ts'").replace("'../../../shared/", "'./"),
      'src/lib/cursor.ts': base('../shared/cursor.ts'),
    } : {}),
    ...(proveedores.has('antigravity') ? {
      'src/lib/chat-antigravity.ts': base('src/lib/antigravity.ts').replace("'../../../shared/salida.ts'", "'./formatos.ts'").replace("'../../../shared/", "'./"),
      'src/lib/antigravity.ts': base('../shared/antigravity.ts'),
    } : {}),
    ...(documentos.length ? { 'src/lib/origenes.ts': base('../shared/origenes.ts') } : {}),
    ...(usaGoogle ? {
      'src/google-login.ts': base('src/google-login.ts'),
      'src/lib/permisos.ts': `// Los permisos mínimos que necesita este flujo.\nexport const PERMISOS = ${JSON.stringify(alcances.map((a) => `https://www.googleapis.com/auth/${a}`), null, 2)}\n`,
    } : {}),
  }
}
