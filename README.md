# FlowSketch para Orca

Un plugin de [Orca](https://github.com/stablyai/orca) para dibujar flujos de IA con nodos, sin programar. Los dibujas a mano o los describes con palabras, y tu agente crea el código con LangGraph en TypeScript.

> **Estado: en diseño.** Todavía no hay un plugin que instalar.

## Primera versión

- Un editor de nodos dentro de Orca.
- Ocho nodos: Inicio, Prompt, Modelo, Búsqueda en documentos, Herramienta, Condición, Aprobación humana y Fin.
- Un cuadro de texto para que la IA dibuje o cambie el flujo.
- Creación y comprobación del código.
- Búsqueda en PDF, Word, PowerPoint, Markdown, texto y CSV de tus carpetas, en páginas públicas y en Google Drive.
- Conexiones con herramientas externas: Gmail, Google Drive y navegación web.
- LangSmith opcional, apagado por defecto.

El diseño, los límites y las decisiones pendientes están en [docs/diseno.md](docs/diseno.md).

FlowSketch es un proyecto independiente. No está afiliado a Orca, n8n, LangChain ni Google.
