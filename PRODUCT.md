# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Personas que no programan y quieren montar un flujo de IA. Usan el editor en su propio equipo, con ratón o con teclado.

## Product Purpose

La persona dibuja un flujo con nodos y FlowSketch crea un proyecto LangGraph en TypeScript, que funciona sin el editor.

- Doce tipos de nodo: Inicio, Prompt, Modelo, Documentos, Herramienta, Condición, Rutas, Evaluador, Orquestador, Unir, Aprobación y Fin.
- Seis formas de partida, cada una con un ejemplo: encadenamiento, paralelización, enrutamiento, orquestador, evaluador y agente. Hay otros tres ejemplos con documentos, correo y páginas web, y un flujo en blanco.
- Los flujos creados pueden leer carpetas, enlaces y Google Drive (PDF, Word, PowerPoint, Markdown, textos y CSV), y usar Gmail, Drive y páginas web.

## Capabilities and Constraints

- El servidor solo escucha en `127.0.0.1`. Los flujos se guardan en `flujos/` y los proyectos en `proyectos/`.
- El dibujo manda. Si alguien editó a mano el código creado, se avisa y se guarda una copia antes de reemplazarlo.
- En los flujos creados, enviar, modificar y borrar en Gmail o Drive, y pulsar y escribir en páginas web, siempre piden aprobación.
- Dibujar, guardar y crear el código funciona sin una IA conectada.
- Los flujos creados usan por defecto el Claude Code del equipo, con la suscripción de quien lo usa y sin clave. Es para uso personal: para dar servicio a otras personas hay que elegir un proveedor con clave (Anthropic, OpenAI o Google).
- Con una IA conectada, la persona puede describir el flujo o un cambio con sus palabras.
- Todo cambio en el dibujo se puede deshacer y rehacer hasta abrir otro flujo. Un flujo incompleto no crea código: dice qué falta y en qué nodo.
- LangSmith es opcional y viene apagado.

Todavía no disponible en el editor:

- «Instrucciones para la IA» en un nodo. El servidor las tiene apagadas. El campo solo aparece si el flujo ya traía texto, para poder borrarlo.

## Brand Commitments

- Nombre: FlowSketch. Icono: `web/public/icono.svg`.
- Español sencillo. Los botones dicen lo que hacen y los errores dicen cómo seguir. Sin emojis.
- Es un proyecto independiente, sin relación con Orca, n8n, LangChain ni Google.

## Accessibility & Inclusion

- Todo se puede hacer con teclado, también conectar nodos: desde el panel, en «Conectar con otro nodo».
- La explicación de cada tipo de nodo se lee al pasar el ratón, al llegar con el teclado y con un lector de pantalla.
- Sigue el tema claro u oscuro del sistema.
