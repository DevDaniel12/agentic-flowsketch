// Por dónde va cada línea: escalonada, rodeando los nodos, y con su etiqueta donde mejor se lee.
import type { Lado } from '../shared/flujo.ts'

export type Punto = { x: number; y: number }
export type Caja = Punto & { width: number; height: number }
export type Union = { id: string; desde: string; hasta: string; ladoDesde: Lado; ladoHasta: Lado; texto: string }
export type Linea = { trazo: string; etiqueta: Punto }

const PUNTO = 7 // Radio del punto de conexión.
/** A qué distancia de un nodo gira la línea y cuánto espacio deja siempre. El segundo caso es para nodos casi pegados. */
const HOLGURAS = [{ vuelta: 27, aire: 12 }, { vuelta: 10, aire: 3 }]
/** Con más nodos en medio que estos, la línea pasa por debajo de alguno: buscar un hueco entre todos dejaría parado el editor. */
const MAX_OBSTACULOS = 12
const HACIA: Record<Lado, Punto> = { arriba: { x: 0, y: -1 }, derecha: { x: 1, y: 0 }, abajo: { x: 0, y: 1 }, izquierda: { x: -1, y: 0 } }
const RUMBOS = Object.values(HACIA)

const alejar = (p: Punto, h: Punto, cuanto: number): Punto => ({ x: p.x + h.x * cuanto, y: p.y + h.y * cuanto })
const borde = (c: Caja, h: Punto): Punto => ({ x: c.x + (c.width * (1 + h.x)) / 2, y: c.y + (c.height * (1 + h.y)) / 2 })
const toca = (a: Punto, b: Punto, c: Caja, aire: number) =>
  Math.max(a.x, b.x) > c.x - aire && Math.min(a.x, b.x) < c.x + c.width + aire && Math.max(a.y, b.y) > c.y - aire && Math.min(a.y, b.y) < c.y + c.height + aire
const tramos = (p: Punto[]) => p.slice(1).map((b, i): [Punto, Punto] => [p[i]!, b])
const orden = (n: number[]) => [...new Set(n)].sort((a, b) => a - b)

/** Un montón: saca siempre el elemento con menor `minimo`. */
function monton<T extends { minimo: number }>() {
  const m: T[] = []
  const poner = (p: T) => {
    let i = m.length
    for (let padre = (i - 1) >> 1; i > 0 && m[padre]!.minimo > p.minimo; padre = (i - 1) >> 1) { m[i] = m[padre]!; i = padre }
    m[i] = p
  }
  const sacar = (): T | undefined => {
    const primero = m[0]
    const ultimo = m.pop()
    if (!m.length || !ultimo) return primero
    let i = 0
    for (let h = 1; h < m.length; h = 2 * i + 1) {
      if (h + 1 < m.length && m[h + 1]!.minimo < m[h]!.minimo) h++
      if (m[h]!.minimo >= ultimo.minimo) break
      m[i] = m[h]!
      i = h
    }
    m[i] = ultimo
    return primero
  }
  return { poner, sacar }
}

/** El camino más corto y con menos giros entre `a` y `b` que no toca los obstáculos, si lo hay. */
function buscar(a: Punto, sale: Punto, b: Punto, entra: Punto, obstaculos: Caja[], { vuelta, aire }: { vuelta: number; aire: number }): Punto[] | undefined {
  const medio = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const xs = orden([a.x, medio.x, b.x, ...obstaculos.flatMap((c) => [c.x - vuelta, c.x + c.width + vuelta])])
  const ys = orden([a.y, medio.y, b.y, ...obstaculos.flatMap((c) => [c.y - vuelta, c.y + c.height + vuelta])])
  type Paso = { i: number; j: number; r: number; coste: number; minimo: number; previo?: Paso }
  const clave = (p: Paso) => (p.i * ys.length + p.j) * 4 + p.r
  const abiertos = monton<Paso>()
  const costes = new Map<number, number>()
  const cerrados = new Set<number>()
  const inicio: Paso = { i: xs.indexOf(a.x), j: ys.indexOf(a.y), r: RUMBOS.indexOf(sale), coste: 0, minimo: 0 }
  abiertos.poner(inicio)
  for (let p = abiertos.sacar(); p; p = abiertos.sacar()) {
    if (cerrados.has(clave(p))) continue
    cerrados.add(clave(p))
    const aqui = { x: xs[p.i]!, y: ys[p.j]! }
    if (aqui.x === b.x && aqui.y === b.y && RUMBOS[p.r] === entra) {
      const camino: Punto[] = []
      for (let q: Paso | undefined = p; q; q = q.previo) camino.unshift({ x: xs[q.i]!, y: ys[q.j]! })
      return camino
    }
    for (const [r, h] of RUMBOS.entries()) {
      const actual = RUMBOS[p.r]!
      if (h.x === -actual.x && h.y === -actual.y) continue
      // Girar no avanza: así también se puede girar al salir y al llegar.
      const gira = r !== p.r
      const i = gira ? p.i : p.i + h.x
      const j = gira ? p.j : p.j + h.y
      const x = xs[i]
      const y = ys[j]
      if (x === undefined || y === undefined) continue
      if (!gira && obstaculos.some((c) => toca(aqui, { x, y }, c, aire))) continue
      // A igual distancia, se prefiere girar a mitad de camino y rodear por debajo.
      const lejos = h.x ? (y === medio.y ? 1 : y < Math.min(a.y, b.y) ? 1.02 : 1.01) : x === medio.x ? 1 : 1.01
      const coste = p.coste + (gira ? 30 : (Math.abs(x - aqui.x) + Math.abs(y - aqui.y)) * lejos)
      const nuevo: Paso = { i, j, r, coste, minimo: coste + Math.abs(b.x - x) + Math.abs(b.y - y), previo: p }
      if (cerrados.has(clave(nuevo)) || (costes.get(clave(nuevo)) ?? Infinity) <= coste) continue
      costes.set(clave(nuevo), coste)
      abiertos.poner(nuevo)
    }
  }
  return undefined
}

type Tanteo = { tramos: [Punto, Punto][]; aire: number }

/** Los puntos donde la línea empieza, gira y termina. En `usadas` y `tanteos` anota de qué dependió. */
export function camino(origen: Caja, ladoDesde: Lado, destino: Caja, ladoHasta: Lado, cajas: Caja[], usadas = new Set<Caja>(), tanteos: Tanteo[] = []): Punto[] {
  usadas.add(origen).add(destino)
  const sale = HACIA[ladoDesde]
  const llega = HACIA[ladoHasta]
  const entra = RUMBOS.find((h) => h.x + llega.x === 0 && h.y + llega.y === 0)!
  const desde = borde(origen, sale)
  const hasta = alejar(borde(destino, llega), llega, PUNTO)
  // Entre dos lados enfrentados y muy juntos, la vuelta se acorta para que quepa.
  const hueco = sale === entra ? (hasta.x - desde.x) * sale.x + (hasta.y - desde.y) * sale.y : 0
  // Un desnivel de pocos píxeles se ve mejor como una recta que como un escalón.
  const desnivel = sale.x ? Math.abs(hasta.y - desde.y) : Math.abs(hasta.x - desde.x)
  if (hueco > 0 && desnivel < 6) {
    const cruzadas = cajas.filter((c) => c !== origen && c !== destino && toca(desde, hasta, c, 0))
    tanteos.push({ tramos: [[desde, hasta]], aire: 0 })
    if (!cruzadas.length) return [desde, hasta]
    for (const c of cruzadas) usadas.add(c)
  }
  let puntos: Punto[] | undefined
  for (const holgura of HOLGURAS) {
    const vuelta = hueco > 0 ? Math.min(holgura.vuelta, hueco / 2) : holgura.vuelta
    const a = alejar(desde, sale, vuelta)
    const b = alejar(hasta, llega, Math.min(holgura.vuelta - PUNTO, vuelta))
    // Casi todas las líneas solo rodean sus dos nodos. Los demás se añaden cuando estorban.
    const obstaculos = [origen, destino]
    let estorban: Caja[] = []
    do {
      obstaculos.push(...estorban)
      const c = buscar(a, sale, b, entra, obstaculos, holgura)
      if (!c) break
      puntos = c
      estorban = cajas.filter((n) => !obstaculos.includes(n) && tramos(c).some(([p, q]) => toca(p, q, n, holgura.aire)))
      tanteos.push({ tramos: tramos(c), aire: holgura.aire })
      for (const n of estorban) usadas.add(n)
      if (!estorban.length) return esquinas([desde, ...c, hasta])
    } while (obstaculos.length + estorban.length <= MAX_OBSTACULOS)
    puntos ??= [a, sale.x ? { x: a.x, y: b.y } : { x: b.x, y: a.y }, b]
  }
  return esquinas([desde, ...puntos!, hasta])
}

/** Quita los puntos que no son un giro. */
function esquinas(puntos: Punto[]): Punto[] {
  const giros: Punto[] = []
  for (const p of puntos) {
    const recta = (q?: Punto, r?: Punto) => !!q && !!r && ((q.x === r.x && r.x === p.x) || (q.y === r.y && r.y === p.y))
    while (recta(giros.at(-2), giros.at(-1))) giros.pop()
    const ultima = giros.at(-1)
    if (ultima?.x !== p.x || ultima.y !== p.y) giros.push(p)
  }
  return giros
}

function dibujar(p: Punto[]): string {
  return p.map((q, i) => {
    const antes = p[i - 1]
    const despues = p[i + 1]
    if (!antes) return `M${q.x} ${q.y}`
    if (!despues) return `L${q.x} ${q.y}`
    const hacia = (o: Punto) => {
      const largo = Math.hypot(o.x - q.x, o.y - q.y) || 1
      const radio = Math.min(10, largo / 2)
      return `${q.x + ((o.x - q.x) / largo) * radio} ${q.y + ((o.y - q.y) / largo) * radio}`
    }
    return `L${hacia(antes)}Q${q.x} ${q.y} ${hacia(despues)}`
  }).join('')
}

const anchoEtiqueta = (texto: string) => Math.min(150, texto.length * 7.5 + 22)
const ALTO_ETIQUETA = 22

/** El sitio de la línea donde la etiqueta no tapa nodos, otras etiquetas ni otras líneas, lo más centrado posible. */
function colocar(texto: string, propia: Punto[], cajas: Caja[], puestas: Caja[], otras: [Punto, Punto][]): Punto {
  const width = anchoEtiqueta(texto)
  const largo = tramos(propia).reduce((s, [a, b]) => s + Math.hypot(b.x - a.x, b.y - a.y), 0)
  // Solo cuenta lo que está cerca de la línea.
  const [x1, x2] = [Math.min(...propia.map((p) => p.x)), Math.max(...propia.map((p) => p.x))]
  const [y1, y2] = [Math.min(...propia.map((p) => p.y)), Math.max(...propia.map((p) => p.y))]
  const zona = { x: x1 - width, y: y1 - 40, width: x2 - x1 + width * 2, height: y2 - y1 + 80 }
  const ocupado = [...cajas, ...puestas].filter((c) => toca(c, { x: c.x + c.width, y: c.y + c.height }, zona, 0))
  const cruces = otras.filter(([p, q]) => toca(p, q, zona, 0))
  let mejor = { coste: Infinity, x: propia[0]!.x, y: propia[0]!.y }
  let recorrido = 0
  for (const [a, b] of tramos(propia)) {
    const tramo = Math.hypot(b.x - a.x, b.y - a.y)
    const horizontal = Math.abs(a.y - b.y) < Math.abs(a.x - b.x)
    const medida = (horizontal ? width : ALTO_ETIQUETA) / 2 + 12
    for (let t = 0; t <= tramo; t += Math.max(6, tramo / 12)) {
      const x = a.x + ((b.x - a.x) * t) / (tramo || 1)
      const y = a.y + ((b.y - a.y) * t) / (tramo || 1)
      // En un tramo corto, la etiqueta va junto a la línea para no esconderla.
      for (const aparte of horizontal && tramo < width + 40 ? [-15, 15] : [0]) {
        const c = { x: x - width / 2, y: y + aparte - ALTO_ETIQUETA / 2, width, height: ALTO_ETIQUETA }
        const pisa = (o: Caja) => Math.max(0, Math.min(c.x + width, o.x + o.width) - Math.max(c.x, o.x)) * Math.max(0, Math.min(c.y + c.height, o.y + o.height) - Math.max(c.y, o.y))
        const coste = Math.abs(recorrido + t - largo / 2) * 0.2 + (aparte > 0 ? 12 : aparte < 0 ? 10 : 0)
          + (aparte || Math.min(t, tramo - t) >= medida ? 0 : 25) // En una esquina no se ve a qué línea pertenece.
          + ocupado.reduce((s, o) => s + pisa(o), 0) + cruces.filter(([p, q]) => toca(p, q, c, 2)).length * 40
        if (coste < mejor.coste) mejor = { coste, x, y: y + aparte }
      }
    }
    recorrido += tramo
  }
  puestas.push({ x: mejor.x - width / 2, y: mejor.y - ALTO_ETIQUETA / 2, width, height: ALTO_ETIQUETA })
  return { x: mejor.x, y: mejor.y }
}

const misma = (a: Caja, b?: Caja) => a === b || (!!b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height)

type Recuerdo = { lados: string; usadas: Map<string, Caja>; tanteos: Tanteo[]; puntos: Punto[] }
/** Las líneas de la última vez. Al mover un nodo solo se buscan de nuevo las que dependen de él. */
let recuerdos = new Map<string, Recuerdo>()

export function trazar(cajas: Map<string, Caja>, uniones: Union[]): Map<string, Linea> {
  const todas = [...cajas.values()]
  const ids = new Map([...cajas].map(([id, c]) => [c, id]))
  const nuevos = new Map<string, Recuerdo>()
  const caminos = uniones.map((u) => {
    const lados = `${u.desde} ${u.ladoDesde} ${u.hasta} ${u.ladoHasta}`
    let r = recuerdos.get(u.id)
    // Vale si no cambió ninguna caja que rodeó y ninguna otra se puso en medio de lo que probó.
    const vale = r?.lados === lados && [...r.usadas].every(([id, c]) => misma(c, cajas.get(id)))
      && !r.tanteos.some((t) => t.tramos.some(([p, q]) => todas.some((c) => toca(p, q, c, t.aire) && !r!.usadas.has(ids.get(c)!))))
    if (!vale) {
      const usadas = new Set<Caja>()
      const tanteos: Tanteo[] = []
      const puntos = camino(cajas.get(u.desde)!, u.ladoDesde, cajas.get(u.hasta)!, u.ladoHasta, todas, usadas, tanteos)
      r = { lados, usadas: new Map([...usadas].map((c) => [ids.get(c)!, c])), tanteos, puntos }
    }
    nuevos.set(u.id, r!)
    return r!.puntos
  })
  recuerdos = nuevos
  const puestas: Caja[] = []
  return new Map(uniones.map((u, i): [string, Linea] => [u.id, {
    trazo: dibujar(caminos[i]!),
    etiqueta: u.texto ? colocar(u.texto, caminos[i]!, todas, puestas, caminos.flatMap((c, j) => (j === i ? [] : tramos(c)))) : caminos[i]![0]!,
  }]))
}
