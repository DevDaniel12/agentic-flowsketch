// Saca el texto de una página o de un correo HTML.

const SIN_TEXTO = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'textarea'])
const EN_LINEA = new Set('a abbr b bdi bdo cite code data dfn em font i img input kbd label mark meta link q s samp small span strong sub sup time u var wbr'.split(' '))
const EN_FILA = new Set(['br', 'li', 'tr', 'dt', 'dd', 'option'])

/** El texto legible de una página. La recorre una sola vez, para que una página hostil no lo haga lento. */
export function textoDeHtml(html: string): string {
  const partes: string[] = []
  let i = 0
  while (i < html.length) {
    const abre = html.indexOf('<', i)
    partes.push(html.slice(i, abre < 0 ? undefined : abre).replace(/\s+/g, ' '))
    if (abre < 0) break
    if (html.startsWith('<!--', abre)) {
      const fin = html.indexOf('-->', abre + 4)
      if (fin < 0) break
      i = fin + 3
      continue
    }
    if (!/[a-z/!?]/i.test(html[abre + 1] ?? '')) { partes.push('<'); i = abre + 1; continue }
    // El final de la etiqueta es el primer «>» fuera de comillas.
    const marca = /["'>]/g
    marca.lastIndex = abre
    let m = marca.exec(html)
    while (m && m[0] !== '>') {
      const cierra = html.indexOf(m[0], m.index + 1)
      if (cierra < 0) { const fin = html.indexOf('>', m.index); marca.lastIndex = fin < 0 ? html.length : fin; m = marca.exec(html); break }
      marca.lastIndex = cierra + 1
      m = marca.exec(html)
    }
    if (!m) break
    i = m.index + 1
    const [, cierre, nombre = ''] = /^<(\/?)([a-z][a-z\d]*)?/i.exec(html.slice(abre, abre + 20))!
    const etiqueta = nombre.toLowerCase()
    if (!cierre && SIN_TEXTO.has(etiqueta) && !(etiqueta === 'svg' && html[m.index - 1] === '/')) {
      const final = new RegExp(`</${etiqueta}`, 'gi')
      final.lastIndex = i
      const f = final.exec(html)
      if (!f) break
      i = f.index
    } else if (etiqueta === 'td' || etiqueta === 'th') partes.push(' ')
    else if (EN_FILA.has(etiqueta)) partes.push('\n')
    else if (etiqueta && !EN_LINEA.has(etiqueta)) partes.push('\n\n')
  }
  return entidades(partes.join('')).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

const SIGNOS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', iquest: '¿', iexcl: '¡', laquo: '«', raquo: '»', ndash: '–', mdash: '—', hellip: '…', euro: '€', pound: '£', copy: '©', reg: '®', deg: '°', ordf: 'ª', ordm: 'º', middot: '·', bull: '•', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', shy: '' }
const ACENTOS: Record<string, string> = { acute: '\u0301', grave: '\u0300', uml: '\u0308', tilde: '\u0303', circ: '\u0302', cedil: '\u0327' }
export const entidades = (t: string) => t.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z])(acute|grave|uml|tilde|circ|cedil)|([a-z]{2,6}));/gi, (todo, dec, hex, letra, acento, signo) => {
  if (letra) return (letra + ACENTOS[acento.toLowerCase()]).normalize('NFC')
  if (signo) return Object.hasOwn(SIGNOS, signo) ? SIGNOS[signo]! : todo
  const n = dec ? Number(dec) : parseInt(hex, 16)
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ''
})
