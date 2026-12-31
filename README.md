# FlowSketch

Editor visual de flujos de IA. Dibujas el flujo con nodos, o lo describes con palabras, y FlowSketch crea un proyecto LangGraph en TypeScript. Puedes ejecutarlo desde el editor y recibir el resultado, sin usar la terminal.

Corre en tu equipo, solo en `127.0.0.1`. No se aloja en internet.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/story-dark.svg">
    <img src="docs/assets/story-light.svg" width="100%" alt="Qué hace FlowSketch: 1 dibujas el flujo con nodos, 2 se crea código LangGraph en TypeScript, 3 lo ejecutas en localhost y ves el resultado en el editor">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/flow-dark.svg">
    <img src="docs/assets/flow-light.svg" width="400" alt="Un token recorre Inicio, Documentos, Modelo, Fin y Aprobación">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/tipos-dark.svg">
    <img src="docs/assets/tipos-light.svg" width="100%" alt="Doce tipos de nodo: Inicio, Prompt, Modelo, Documentos, Herramienta, Condición, Rutas, Evaluador, Orquestador, Unir, Aprobación y Fin">
  </picture>
</p>

FlowSketch es un proyecto independiente. No está afiliado a Orca, n8n, LangChain ni Google.

## Qué necesitas

- [Node.js](https://nodejs.org/) 22.18 o posterior.
- Un navegador.
- Para dibujar con palabras, crear código con instrucciones o ejecutar un nodo con IA, una de estas opciones:
  - Cursor, Antigravity o Claude Code instalados y con la sesión iniciada.
  - O una clave de Anthropic, OpenAI o Google.

Dibujar a mano y guardar un flujo funciona sin IA.

## Instalar y abrir

En una terminal:

```
git clone https://github.com/DevDaniel12/agentic-flowsketch.git
cd agentic-flowsketch
npm install
npm start
```

Cuando veas `FlowSketch está en http://localhost:5180`, abre esa dirección en el navegador.

Si el puerto 5180 está ocupado, elige otro:

```
$env:PORT=5181; npm start
```

En macOS o Linux: `PORT=5181 npm start`.

Para detener FlowSketch, pulsa Ctrl+C en la terminal.

## Primer recorrido

1. Pulsa **Abrir** y elige el ejemplo **Pregunta a tus documentos**, o empieza un flujo en blanco.
2. Mueve y conecta nodos. También puedes describir el flujo o un cambio en el cuadro de la IA.
3. Completa lo que falte. Un flujo incompleto dice qué falta y en qué nodo.
4. Pulsa **Crear y ejecutar**. FlowSketch pregunta lo que pide el Inicio, muestra por qué nodos va, pide las aprobaciones y entrega el resultado.

Los flujos se guardan en `flujos/`. Los proyectos creados quedan en `proyectos/`.

## Nodos

Hay doce tipos: Inicio, Prompt, Modelo, Documentos, Herramienta, Condición, Rutas, Evaluador, Orquestador, Unir, Aprobación y Fin.

En un nodo que lo admite puedes escribir **Instrucciones para la IA**. El código creado las cumple y no gana permisos ni se salta una aprobación.

El nodo **Documentos** pide una carpeta, una página pública o un enlace de Google Drive. Lee PDF, Word, PowerPoint, Markdown, textos y CSV.

El nodo **Herramienta** usa Gmail, Google Drive o páginas web. Enviar, modificar y borrar, y pulsar o escribir en una página, siempre piden tu aprobación.

## Modelo e IA

En la barra del editor eliges el proveedor y el modelo para todos los nodos, o lo cambias en cada uno. Por defecto se usa Cursor, con el modelo `grok-4.7-high`.

Si un nodo Modelo usa una carpeta o un enlace de agente, ahí van sus instrucciones y skills. Esa carpeta no aparece en los ajustes generales del flujo.

## Claves y Google

Las claves de pago y el acceso a Google van en un archivo `.env` en la carpeta de FlowSketch. Sirven para todos los flujos. La app no las pide en pantalla.

Crea `.env` con un editor de texto. Pon solo las líneas que uses:

```
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
GOOGLE_API_KEY=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
LANGSMITH_API_KEY=
```

No compartas `.env` ni lo subas a internet.

Si un flujo usa Gmail o Google Drive, sigue [docs/google.md](docs/google.md) para crear el cliente OAuth y conectar la cuenta. Esa guía está escrita para el proyecto creado; en FlowSketch las mismas claves van en el `.env` de la carpeta de FlowSketch, y la conexión se hace al ejecutar el flujo.

LangSmith es opcional y viene apagado.

## El proyecto creado

**Crear y ejecutar** ya entrega el resultado. Si quieres el código, el proyecto queda en `proyectos/` y también funciona sin el editor:

```
cd proyectos/nombre-del-flujo
npm install
npm start
```

Si ese proyecto usa claves o Google, copia su `.env.example` como `.env` y completa las líneas. Para Google, `npm run google` conecta la cuenta.

## Límites

- El servidor solo escucha en este equipo.
- Las páginas web tienen que ser públicas. Una dirección privada no se abre.
- Un proxy de empresa puede impedir la navegación.
- Si una página muestra un aviso del navegador, FlowSketch lo cierra sin aceptarlo.
- Si un archivo o el conjunto pesa más de 1 GB, FlowSketch avisa y sigue.
- Un flujo detenido se puede reanudar: al abrirlo pregunta si continuar por donde se dejó.

## Licencia

MIT. Ver [LICENSE](LICENSE).
