---
name: FlowSketch
description: Editor de flujos de IA para personas que no programan
colors:
  fondo: "#f4f6f9"
  superficie: "#ffffff"
  suave: "#eef1f6"
  borde: "#d5dbe5"
  borde-campo: "#7f8a9c"
  texto: "#1a2230"
  tenue: "#536074"
  acento: "#2457d6"
  sobre-acento: "#ffffff"
  linea: "#73809a"
  si: "#157a3c"
  no: "#b82828"
  aviso: "#c26a00"
typography:
  title:
    fontFamily: "system-ui, 'Segoe UI', sans-serif"
    fontSize: "19px"
    fontWeight: 700
    lineHeight: 1.3
  section:
    fontFamily: "system-ui, 'Segoe UI', sans-serif"
    fontSize: "15px"
    fontWeight: 700
  body:
    fontFamily: "system-ui, 'Segoe UI', sans-serif"
    fontSize: "14px"
    lineHeight: 1.45
  secondary:
    fontFamily: "system-ui, 'Segoe UI', sans-serif"
    fontSize: "13px"
  label:
    fontFamily: "system-ui, 'Segoe UI', sans-serif"
    fontSize: "12px"
rounded:
  control: "8px"
  nodo: "12px"
  dialogo: "14px"
components:
  button:
    backgroundColor: "{colors.superficie}"
    textColor: "{colors.texto}"
    rounded: "{rounded.control}"
    padding: "7px 14px"
  button-principal:
    backgroundColor: "{colors.acento}"
    textColor: "{colors.sobre-acento}"
    rounded: "{rounded.control}"
    padding: "7px 14px"
  nodo:
    backgroundColor: "{colors.superficie}"
    rounded: "{rounded.nodo}"
    padding: "10px 12px"
    width: "200px"
---

# Design System: FlowSketch

## Overview

Una herramienta de trabajo: superficies neutras, un solo azul de acento y el color reservado para reconocer los tipos de nodo. Todo está en `web/estilos.css`, sin biblioteca de componentes. El lienzo usa React Flow.

## Colors

- Cada variable tiene su valor claro y oscuro con `light-dark()`. Arriba están los claros. Los oscuros principales son: fondo `#12151b`, superficie `#1b2028`, texto `#e9edf4`, acento `#8fb2ff`.
- El acento marca la acción principal, lo elegido y el foco.
- `si` y `no` colorean las salidas Sí y No. La de No va además con trazo discontinuo.
- Cada tipo de nodo tiene su color en `.tipo-*`, igual en los dos temas, con el icono en blanco.

## Typography

Letra del sistema. 19 px para el título de un panel o diálogo, 15 px para una sección, 14 px para el texto, 13 px para el texto secundario y 12 px como mínimo. El nombre de un nodo usa 16 px. Rutas, órdenes y código usan `ui-monospace`.

## Layout

- Tres zonas: «Añadir» (208 px), lienzo y panel (300 px).
- Hasta 1080 px de ancho, la primera pasa a 64 px, solo con iconos, y el panel a 280 px.
- «Añadir» agrupa los tipos por uso. La explicación del tipo señalado sale abajo o, en la versión estrecha, junto a la columna.

## Elevation & Depth

Bordes de 1 px. La sombra suave (`--sombra`) es para lo que flota sobre el lienzo. Los diálogos llevan una mayor y oscurecen el fondo.

## Shapes

Controles de 8 px, nodos de 12 px y diálogos de 14 px. Los iconos usan 7 u 8 px. Etiquetas, datos y estado de la IA van en píldora.

## Components

- **Nodo:** icono, tipo, nombre y una línea de detalle. Por debajo del 85 % de escala muestra solo el icono y el nombre, más grandes, sin cambiar de tamaño.
- **Nodo incompleto:** una «!» en su esquina. Al elegirlo, el panel dice qué falta. Sin nada elegido, el panel lo lista todo y cada punto lleva a su nodo.
- **Miniatura:** dibuja la forma de un flujo con los mismos iconos, colores y líneas que el lienzo.
- **Insertar dato:** un botón junto al título del campo abre la lista de datos y se cierra al elegir uno.
- **Ejecución:** una franja bajo el lienzo, que sigue a la vista. Pregunta, pide decisiones y entrega el resultado. La ruta y el código van plegados.
- **Por dónde va:** el nodo que trabaja late y gira; el que espera a la persona lleva «?», el terminado «✓» y el que falla «×». La línea en uso se mueve, con un punto que la recorre. Sin movimiento si el sistema lo pide.
- **Puntos de conexión:** ocultos salvo donde hay una línea o bajo el ratón.

## Do's and Don'ts

- Al abrir un flujo, no alejar por debajo del 50 %. Si no cabe, se empieza por el principio.
- No bajar de 12 px en la interfaz. En el lienzo, el tamaño depende de la escala.
- No usar el color como única señal: siempre hay icono, texto o trazo.
- No mostrar controles de funciones que todavía no existen.
