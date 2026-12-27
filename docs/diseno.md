# Diseño de FlowSketch

Estado al 2026-12-26. Es un documento de diseño, no un plan de construcción.

## Recorrido

1. El usuario crea un archivo de flujo en Orca y se abre el editor de nodos.
2. Dibuja a mano, o describe el flujo y su agente modifica el archivo. El lienzo se actualiza.
3. Pulsa un botón y el agente crea un proyecto LangGraph en TypeScript.
4. El plugin comprueba que el código sea válido.

El dibujo manda. Si el código se editó a mano, el plugin avisa antes de reemplazarlo.

## Piezas

| Pieza | Función |
|---|---|
| Editor de nodos | Dibujar y configurar. Es un editor propio de Orca y no tiene acceso a internet |
| Proceso de fondo | Abrir el agente del usuario y comprobar el resultado |
| Servidores MCP | Conectar Gmail, Drive y el navegador |
| Código creado | El flujo final. Funciona sin el plugin |

## Conexiones externas

La propuesta es que el nodo Herramienta use MCP, un protocolo común para conectar herramientas a la IA. Así, añadir otro servicio no exige una integración a medida.

| Servicio | Propuesta | Condición |
|---|---|---|
| Gmail | Servidor MCP oficial de Google | El usuario crea un proyecto de Google Cloud y un cliente OAuth |
| Drive | Servidor MCP oficial de Google | Igual que Gmail |
| Web | Playwright MCP | Node.js 20 o posterior y un navegador |

El acceso que Orca da a los agentes no pasa al código creado: ese código necesita sus propias credenciales. Falta comprobar cómo obtenerlas de forma sencilla.

## Límites de un plugin de Orca

- El editor no puede conectarse a internet; la red va en el proceso de fondo o en los servidores MCP.
- Todavía no puede incluir skills ni conexiones de cuentas: Orca reserva esos campos.
- Un plugin admite como máximo 2.000 archivos y 50 MiB.
- Para aparecer en el directorio debe ser gratis y no recoger datos del usuario.

## Seguridad

- El plugin no pide ni guarda claves. El código creado las lee de variables de entorno.
- Un correo, un documento o una página web puede contener instrucciones maliciosas. Su texto se trata como datos.
- Enviar, modificar o borrar algo debería pasar por el nodo Aprobación humana.
- Un archivo de flujo ajeno se valida antes de usarlo.

## Fuera de la primera versión

- Horarios y disparadores.
- Páginas web y bases vectoriales externas como fuentes de la búsqueda en documentos.
- Agentes y terminales de Orca como nodos.
- Convertir código en dibujo.

## Pendiente de decidir

- Qué puede hacer un flujo en Gmail y Drive: leer, crear borradores o también enviar y modificar.
- Si el lienzo ejecuta el flujo desde la primera versión.
- La licencia.

## Pendiente de comprobar

- Cómo sabe el plugin que el agente terminó o falló.
- Qué índice local usar y de dónde salen los vectores de búsqueda.
- Si la comprobación del código puede evitar una instalación pesada.
- La versión mínima de Orca.
