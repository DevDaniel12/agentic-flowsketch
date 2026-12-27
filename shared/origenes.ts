// De dónde salen los documentos: una carpeta o un enlace por línea.
export const separarOrigenes = (t: string): string[] => [...new Set(t.split('\n').map((l) => l.trim()).filter(Boolean))]

/** Dice qué tiene de malo un origen, o nada si se puede usar. */
export function revisarOrigen(o: string): string | undefined {
  const valida = /^[^\\:*?"<>|\x00-\x1f]+$/.test(o) && !o.startsWith('/') && !o.split('/').some((s) => s === '..' || s.startsWith('.'))
  return valida ? undefined : `La carpeta «${o}» debe estar dentro del proyecto.`
}
