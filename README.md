# FlowSketch

**Editor visual local para crear flujos de IA con LangGraph y TypeScript.**

FlowSketch permite dibujar un flujo con nodos, configurarlo sin escribir código y generar un proyecto independiente que puede ejecutarse desde la terminal. También puede redibujar el flujo desde una descripción en lenguaje natural cuando hay una IA conectada.

> FlowSketch es una aplicación web local independiente. No es un plugin de Orca y no está afiliado a Orca, n8n, LangChain ni Google.

## Qué puedes hacer

- Dibujar, guardar y abrir flujos en un lienzo visual.
- Usar 12 tipos de nodo: Inicio, Prompt, Modelo, Documentos, Herramienta, Condición, Rutas, Evaluador, Orquestador, Unir, Aprobación y Fin.
- Empezar con plantillas de encadenamiento, paralelización, enrutamiento, orquestador, evaluador o agente.
- Pedir a una IA que cree o modifique el dibujo.
- Crear y comprobar un proyecto LangGraph en TypeScript.
- Conectar documentos locales, páginas web, Gmail y Google Drive.
- Deshacer y rehacer cambios hasta abrir otro flujo.
- Usar el editor sin una IA conectada.

## Requisitos

- Node.js 22.18 o posterior.
- npm.
- Claude Code instalado y con la sesión iniciada, o una clave de API de Anthropic para usar la IA del editor.

## Inicio rápido

Desde la raíz del proyecto:

```bash
npm install
npm start
```

Abre `http://localhost:5180`.

El servidor solo escucha en `127.0.0.1`, por lo que no está expuesto a otras máquinas de la red.

Para cambiar el puerto:

```bash
PORT=3000 npm start
```

## Usar el editor

1. Pulsa **Abrir** para elegir una plantilla o crear un flujo nuevo.
2. Añade nodos desde la paleta y conéctalos desde el panel.
3. Configura cada nodo con sus campos.
4. Guarda con **Guardar** o `Ctrl+S`.
5. Pulsa **Crear código** para generar el proyecto.

FlowSketch muestra los campos o nodos incompletos antes de crear el código. Si el proyecto generado ya fue editado a mano, FlowSketch avisará antes de reemplazarlo y guardará una copia de seguridad.

Todo cambio puede deshacerse con `Ctrl+Z` y rehacerse con `Ctrl+Y`.

## Conectar una IA

FlowSketch detecta la IA al iniciar el servidor.

### Claude Code

Instala Claude Code, inicia sesión y reinicia FlowSketch:

```bash
claude
npm start
```

Esta opción usa la suscripción de Claude Code del equipo y está pensada para uso personal.

### API de Anthropic

Configura una clave y reinicia el servidor:

```bash
ANTHROPIC_API_KEY=tu_clave npm start
```

También puedes usar `ANTHROPIC_AUTH_TOKEN` si tu entorno utiliza un token de autenticación.

Sin ninguna IA disponible, todavía puedes dibujar, guardar y crear proyectos sin asistentes de lenguaje.

Los proyectos generados pueden configurar Anthropic, OpenAI o Google como proveedor según los nodos que contenga el flujo. Sus claves se escriben en el `.env` del proyecto generado.

## Desarrollo

Inicia Vite como middleware de desarrollo:

```bash
npm run dev
```

Comprueba tipos, compila el editor y ejecuta las pruebas:

```bash
npm run typecheck
npm run build
npm test
```

El servidor de producción prepara `dist/` automáticamente si el editor necesita recompilarse.

## Archivos generados

Los archivos locales de FlowSketch no forman parte del editor generado ni se deben subir a repositorios públicos:

| Ruta | Contenido |
|---|---|
| `flujos/` | Flujos guardados en JSON |
| `proyectos/` | Proyectos LangGraph creados |
| `.env` | Variables locales |
| `dist/` | Editor compilado |

Cada proyecto creado contiene su propio `package.json`, código fuente, configuración y `.env.example`.

## Integraciones

- Los documentos pueden venir de carpetas locales, enlaces públicos y Google Drive.
- Gmail y Google Drive usan credenciales OAuth creadas por el usuario.
- Las acciones sensibles de Gmail y Drive, como enviar, modificar o borrar, deben confirmar antes de ejecutarse.
- LangSmith puede activarse desde el proyecto generado, pero viene desactivado.

La configuración paso a paso de Google está en [docs/google.md](docs/google.md).

## Seguridad

- FlowSketch mantiene el servidor enlazado a `127.0.0.1`.
- No incluye ni comparte las claves configuradas por el usuario.
- Las credenciales y los flujos locales se mantienen fuera de `dist/`.
- El texto de documentos, correos y páginas se trata como datos, no como instrucciones confiables.
- Los proyectos generados leen sus claves desde variables de entorno.

## Documentación y estructura

- [Documento de producto](PRODUCT.md)
- [Sistema de diseño](DESIGN.md)
- [Diseño histórico](docs/diseno.md)
- [Conectar Gmail y Google Drive](docs/google.md)

```text
shared/   Modelo, validación y ejemplos compartidos
server/   API local, selección de IA y generación de proyectos
web/      Interfaz React y lienzo visual
template/ Plantilla usada para crear proyectos
tests/    Pruebas del editor y del servidor
docs/     Guías de configuración y diseño
```

FlowSketch es un proyecto independiente. La licencia aún no está definida.
