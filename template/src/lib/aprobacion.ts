import { interrupt } from '@langchain/langgraph'

export type Peticion = { titulo: string; detalle: string }

/** Muestra como [U+200B] lo que no se ve o cambia el orden del texto: códigos de terminal, marcas de dirección, espacios de ancho cero. Los emojis se conservan. */
export const visible = (t: string) =>
  t.replace(/\r\n?/g, '\n').replace(/[\n\t]|\p{RGI_Emoji}|([\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800])/gv, (todo, oculto?: string) =>
    oculto ? `[U+${oculto.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}]` : todo)

/** Un dato ajeno en una sola línea, para que no pueda simular otros campos. */
export const enLinea = (t: string) => visible(t.replace(/\s+/g, ' ').trim())

/** Un texto ajeno de varias líneas, con una barra en cada una para distinguirlo de los datos de la aprobación. */
export const citar = (t: string) =>
  visible(t).replace(/\p{Zs}{20,}|\t{3,}/gu, (s) => `[${s.length} espacios]`).split('\n').map((l) => `│ ${l}`).join('\n')

/** Detiene el flujo hasta que una persona decide. Solo un `true` explícito cuenta como aprobación. */
export function pedirAprobacion(titulo: string, detalle: string): boolean {
  const respuesta = interrupt<Peticion, { aprobado?: unknown } | null>({ titulo: enLinea(titulo), detalle: visible(detalle) })
  return respuesta?.aprobado === true
}

export const RECHAZADO = 'La persona rechazó esta acción. No la repitas ni busques otra forma de hacerla.'
