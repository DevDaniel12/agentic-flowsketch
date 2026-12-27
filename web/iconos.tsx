import type { Tipo } from '../shared/flujo.ts'

const TRAZOS: Record<Tipo, string> = {
  inicio: 'M8 5.5v13l10-6.5z',
  prompt: 'M5 6h14M5 11h14M5 16h8',
  modelo: 'M12 3.5l2.1 6.4 6.4 2.1-6.4 2.1L12 20.5l-2.1-6.4L3.5 12l6.4-2.1z',
  documentos: 'M7 3.5h7l4 4v13H7zM14 3.5v4h4M10 12h5M10 16h5',
  herramienta: 'M9 3.5v5M15 3.5v5M6.5 8.5h11v3.5a5.5 5.5 0 0 1-11 0zM12 17.5v3',
  condicion: 'M4 12h4M8 12l8-6h4M8 12l8 6h4M17.5 3.5L20 6l-2.5 2.5M17.5 15.5L20 18l-2.5 2.5',
  aprobacion: 'M12 11a3.7 3.7 0 1 0 0-7.4 3.7 3.7 0 0 0 0 7.4M4.5 20c.4-4 3-6 6.5-6M14 17.5l2.3 2.3 4.2-4.6',
  fin: 'M6 21V4M6 5h12l-2.5 4 2.5 4H6',
}

export const Icono = ({ tipo }: { tipo: Tipo }) => (
  <span className={`icono tipo-${tipo}`} aria-hidden="true">
    <svg viewBox="0 0 24 24"><path d={TRAZOS[tipo]} /></svg>
  </span>
)
