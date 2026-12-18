# flux

## 3.1.1

## Changes

### Fixed

- On macOS, dialogs such as confirmations and **Cuentas de WhatsApp** (WhatsApp accounts) stretched to the full height
  of the window. They take the height of their content again, and their text stays sharp.

Coming from 3.0? Flux 3.1 brought the AI assistant, undo and a new result viewer: see
[what's new in 3.1](https://github.com/BradMoyetones/flux/releases/tag/v3.1.0).

## 3.1.0

## AI assistant

Open **Asistente** (Assistant) in the editor with the button in the bar or `⌘I` (`Ctrl+I` on Windows and Linux) and
describe what you want to automate. It adds and connects nodes, fills in their settings, tests them and explains why one
fails. Everything it does in a reply is undone at once, from the chat or with `⌘Z`.

- Mention a node with `@`, or select it and press `⌘I`, to ask about it. A failed node has a button that brings its
  error to the chat.
- The nodes it adds are laid out next to the ones they come from, with each branch of an **Si / si no** (If / else) on
  its own row.
- Conversations are saved with the workflow. Reopen the workflow and the last one is there, and the model remembers it;
  older ones are under **Conversaciones** (Conversations). The model gives each one a short title.
- In **Ajustes → IA** (Settings → AI) you choose whether it asks before changing the canvas or before testing nodes that
  act outside Flux.

## Choose a model

Pick the provider and the model from the chat:

- **Anthropic**, **OpenRouter** or **Google Gemini** with your own API key. Recommended and free models come first.
- **En tu equipo** (On your computer): Ollama or LM Studio. The conversation never leaves your computer.
- **Claude Code**: uses the plan you are signed in to with `claude`, with no key in Flux. It can only use Flux's own
  tools.

Keys are stored in the system keychain and only sent to their provider. On models that support it, **Esfuerzo**
(Effort) in the model picker sets how much the model thinks: less is faster and uses fewer tokens.

## Undo and redo

The editor has undo and redo (`⌘Z` and `⇧⌘Z`, or `Ctrl+Z` and `Ctrl+Y`) for every change to a workflow, and **Descartar** (Discard) goes back to
the saved version.

## Node results

A node's result opens in a viewer with syntax colors, and each response has its own tab. An HTML response can be seen as
a page, without running its scripts. The bottom panel can grow taller, and links open in your browser.

## Changes

### New

- After an update, Flux shows what changed once. You can open it again from **Ajustes → Acerca de → Novedades**
  (Settings → About → What's new).
- On Windows 11 the window uses the Mica Alt backdrop.
- A redesigned installer window on macOS.

### Improved

- Tabs and bars that don't fit scroll sideways, with arrows at the edge.
- Long lists, like time zones and models, open at once.

### Fixed

- Text on the canvas and in dialogs looks sharp after zooming or moving.

## 3.0.0

## Before you update

Your workflows open as before and do the same thing. Saving one converts it to the new format, which earlier versions
don't fully understand. If you share workflows, update Flux on every computer.

## New interface

The list shows when each workflow runs next and how its last run ended. In the editor, nodes are on the left, their
settings on the right, and runs and the console at the bottom.

A scheduled workflow has an **Activo** (Active) switch that pauses it without losing its schedule. A workflow you have
just scheduled becomes active when you save it.

## WhatsApp

Flux connects to WhatsApp again, and a single process now serves all your accounts. Each account shows whether it is
connected, reconnecting or logged out, and why. Before sending, Flux waits for the connection to come back and checks
that the number has WhatsApp.

## New nodes

- **Extraer** (Extract) takes a value out of a page or a response.
- **Si / si no** (If / else) picks a path based on a condition.
- **Asignar datos** (Assign data) prepares values for the next nodes.
- **Esperar** (Wait) pauses the workflow.

Any node can retry, or let the workflow continue if it fails. **Probar** (Test) runs a single node with the data left by
the previous ones.

The HTTP node keeps the session between requests, sends files, and can be created by pasting a `cURL` command:

```bash
curl https://example.com/api/visits -H "Accept: application/json"
```

## Secret variables

In **Ajustes → Variables** (Settings) you can create variables and mark them as secret. Their value is stored in the
system keychain and masked in the history and the console. Use them in any field:

```json
{ "user": "ana", "password": "{{vars.portal_password}}" }
```

## Changes

### New

- History with what each node received and returned.
- Duplicate nodes, and right-click menus on workflows, nodes and tabs.
- Tabs you can reorder, and keyboard shortcuts.
- New logo.

### Improved

- Settings are down to six sections.
- The workflow list remembers its view and order.
- Renaming a node updates the expressions that use it.
- A damaged file opens with whatever can be read, and a copy is kept before replacing it.
- Flux is now licensed under GPL-3.0.

### Fixed

- Creating a workflow no longer replaces another one with the same name, and deleted ones go to the trash.
- Connections keep their output when saving.
- A loop or an unexpected error ends the run with a message instead of leaving it stuck.

### Security

- The WhatsApp process no longer opens a port on your computer.
- The window only has the permissions it uses.

## 2.1.0

### Minor Changes

- ed68f8a: ### Mejoras Core y Estabilidad
    - **Tipado Estricto de Errores (AppError):** Se ha reescrito por completo el sistema de manejo de excepciones en el backend (Rust). Ahora todos los módulos (Workspaces, Ejecución de Flujos, Sidecars y Almacenamiento) se comunican mediante un sistema de errores fuertemente tipado. Esto elimina las fallas silenciosas, mejora drásticamente la observabilidad para debugging y asegura una comunicación IPC mucho más predecible con la interfaz de usuario.
    - **Single Source of Truth (Configuración):** Se ha unificado la persistencia de la aplicación. Eliminamos archivos de configuración redundantes (`.app-settings.json`) consolidando absolutamente toda la configuración, índices de flujos y estado del usuario en un único y robusto `user-settings.json`. El backend ahora refleja 1:1 el estado exacto de Zustand.
    - **Factory Reset "Nuclear":** Se ha implementado un nuevo sistema de restablecimiento de fábrica sumamente estricto. Al solicitar un borrado de la aplicación, Flux ahora destruye de manera física las cachés, cierra forzosamente todos los subprocesos de WhatsApp, purga los stores en memoria y elimina archivos residuales del sistema antes de forzar un reinicio limpio. ¡Cero "datos fantasma" garantizado!

    ### Interfaz de Usuario y Experiencia (UX)
    - **Soporte Nativo de Avatares:** Hemos reescrito el motor de carga de imágenes de perfil. Al eliminar la dependencia de procesamiento de imágenes de terceros, Flux ahora guarda copias exactas del archivo original. Esto significa soporte inmediato para **GIFs animados** y formatos especiales del sistema operativo (como **HEIF/HEIC** de Apple), sin pérdida de calidad ni bloqueos de formato.
    - **Mejoras en el Onboarding:** Solucionamos un error de "carrera" (race condition) e hidratación (manejo de datos nulos/indefinidos) durante el arranque inicial que causaba que la aplicación saltara erróneamente la pantalla de bienvenida.
    - **Reducción de Peso del Binario:** Al eliminar dependencias pesadas de procesamiento de imágenes (`image` crate), logramos compilar un binario de escritorio mucho más ligero y de arranque más rápido.

## 2.0.0

### Major Changes

- c59ee05: # Flux v2.0.0 - The Automation Engine Update

    La versión 1.0.0 nos dio las bases visuales, pero la **versión 2.0.0** es donde la verdadera magia ocurre. Flux ya no es solo un lienzo de nodos; ahora es un **Motor de Automatización Local-First** capaz de orquestar flujos de trabajo complejos, mantener estados y ejecutar tareas en segundo plano.

    Hemos reescrito el núcleo del motor en Rust, integrado un sidecar en Go para WhatsApp y rediseñado la interfaz para que se sienta como un verdadero IDE.

    ### Major Features (Nuevas Funcionalidades Core)
    - **Motor de Ejecución DAG (Grafos Acíclicos Dirigidos):** El motor ahora respeta la topología matemática de tus conexiones. Los nodos esperan de forma inteligente a que sus "padres" terminen con éxito antes de ejecutarse, permitiendo bifurcaciones y flujos complejos.
    - **Scheduling Avanzado (Cron Engine):** Los flujos ahora tienen vida propia. Puedes programar automatizaciones mediante expresiones Cron, definiendo fecha/hora de inicio (`starts_at`), fecha de expiración (`expires_at`) y límite máximo de ejecuciones.
    - **Motor de Interpolación (Templating):** ¡Los datos ahora fluyen! Puedes pasar información de un nodo a otro usando plantillas como `{{node1.data.body}}` o acceder a variables globales del sistema como `{{global.timeEmoji}}`.
    - **Terminal de Depuración Integrada (DevTools):** Hemos incorporado una terminal en tiempo real (basada en `xterm.js`) que muestra los logs crudos del motor de Rust y del Sidecar con colores ANSI nativos, dándote visibilidad absoluta de qué está ocurriendo bajo el capó (estilo VS Code).

    ### Plugins Oficiales (Nodos)
    - **Nuevo Plugin HTTP:** Un cliente HTTP súper vitaminado. Soporta configuración completa (Headers, Query Params, Body Builder) y cuenta con un **Cookie Jar Global**. Si activas `persistCookies`, las sesiones de autenticación viajarán automáticamente de un nodo HTTP al siguiente sin que tengas que mapearlas manualmente.
    - **Nuevo Plugin WhatsApp (vía Go Sidecar):** Hemos integrado un Sidecar escrito en Go para manejar conexiones de WhatsApp ultrarrápidas y seguras. Genera el código QR nativo en la interfaz, guarda la sesión y te permite enviar mensajes automatizados con todo el contexto de tu flujo.

    ### Interfaz y Experiencia de Usuario (UI/UX)
    - **Layout de IDE Profesional:** Decimos adiós a los modales flotantes. Ahora el Canvas cuenta con paneles redimensionables (Resizable Panels) para la Configuración de Nodos, Ajustes Globales del Flujo y el Inspector de Ejecución.
    - **Analíticas y Metadatos en Tiempo Real:** El backend ahora registra históricamente la "Última Ejecución" y el "Conteo total" para cada flujo, guardándolo en el archivo y actualizando la interfaz instantáneamente vía eventos IPC.
    - **Sincronización de Estado (Hidratación):** La interfaz ahora sabe exactamente si un flujo Cron está corriendo o esperando en segundo plano, sobreviviendo incluso a las recargas (F5) de la ventana gracias al nuevo sistema de hidratación de Zustand.
    - **Migración a Shadcn UI:** Hemos limpiado componentes obsoletos, adoptando componentes nativos y minimalistas de Shadcn para una experiencia visual cohesiva.

    ### Under the Hood (Arquitectura y Rendimiento)
    - **Nuevo formato de archivo `.flux`:** Los flujos ahora se guardan bajo su propia extensión, garantizando un escaneo exclusivo y limpio en tus workspaces.
    - **Ultra-rendimiento en I/O:** Cambiamos la lógica de escaneo de archivos a la librería `ignore` en Rust, haciendo que la lectura de workspaces masivos sea prácticamente instantánea.
    - **Manejo de Errores Unificado (`AppError`):** El sistema nunca hace _panic_. Todo error (HTTP, Storage, WhatsApp o Scheduler) es capturado, categorizado y emitido al frontend de forma elegante.
    - **Contract Injection (Backwards Compatibility):** Los archivos antiguos son parcheados automáticamente en memoria por Rust con los nuevos campos requeridos (como `metadata`), asegurando que nunca pierdas tus flujos creados en versiones anteriores.
