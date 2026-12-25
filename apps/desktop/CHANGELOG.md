# flux

## 4.1.1

A small version with one fix.

## Fixed

- **After an update, Flux could look as if it had not opened.** If it had started with your computer, it came back
  hidden in the tray. The first time you open a new version, the window now always shows. Starting with your computer
  still leaves it in the tray, as before.
- **Reiniciar ahora** (Restart now) appeared when the update had been downloaded but not installed yet. On macOS and
  Linux it now waits until it is installed. On Windows it is gone: the installer closes Flux and opens it again.

Coming from 4.0? The big changes are in
[what's new in 4.1](https://github.com/BradMoyetones/flux/releases/tag/v4.1.0). Read "Before you update" there: once
you save a workflow with an HTTP node in 4.1, version 4.0.1 and earlier can't open it.

## 4.1.0

Trying an API used to mean opening another program, getting the request right there and copying it into Flux. This
version is about not needing that other program. The assistant and the editor's speed got the rest of the work.

## Before you update

- **Your workflows open as before.** Cookies written by hand in an HTTP node become a table. Nothing is written until
  you save.
- **A saved workflow with an HTTP node doesn't go back.** Once saved in 4.1, version 4.0.1 and earlier can't open it. If
  you share workflows, update Flux on every computer, or keep a copy.
- **The assistant starts in Manual mode**: it asks before it changes or runs anything. You can change it under the chat.

## The HTTP node

The method and the address share one bar, and the rest is in tabs that show what each one has set: **Parámetros**
(Parameters), **Autenticación** (Authentication), **Cabeceras** (Headers), **Cuerpo** (Body), **Cookies** and
**Ajustes** (Settings). **Ampliar** (Enlarge) opens it wide, with the request and the response side by side.

- **What came back**: status, time spent in each step, size, headers, cookies, redirects and what was really sent.
- **GraphQL**: the query, its variables and which operation to run. If the answer brings errors, the node fails even
  when the server says 200. You can turn that off.
- **OAuth 2.0**: create an access in **Ajustes → Conexiones** (Settings → Connections), with your account or from server
  to server, and use it in any HTTP node. Flux renews the permission when the service allows it.
- **Client certificates**, for servers that ask for one: PEM files, or a `.p12` or `.pfx`. Flux only shows it to the
  server in the address, never to another site it redirects to.
- **cURL both ways**: paste a command to fill in the node, or copy the node as a command.
- **Also new**: Digest authentication, any method, sending a file as the body, a proxy, choosing the HTTP version, and
  editing any table as text.

JSON and GraphQL are written in the same editor as scripts, with line numbers, folding and search.

Some sites that rejected Flux now answer: it speaks HTTP/2 and accepts compressed responses, as browsers do.

## The assistant

It could edit the canvas and test nodes. Now it can also run the whole workflow and wait for it, read past runs and the
console, save, activate or pause, work on your other workflows, and manage variables, connections and settings. All its
changes to a workflow in one reply are undone in one step.

You choose how much it asks, under the chat or with **Shift+Tab**:

- **Manual**: asks before changing or running anything.
- **Aceptar cambios** (Accept changes): changes the canvas without asking. It still asks to run, save or delete.
- **Autónomo** (Autonomous): asks for nothing. It can run code on your computer, send messages and delete workflows.

Before it runs code on your computer, the request shows you all of it.

In the chat, every message and block of code can be copied, long messages fold, and the box where you write grows and can
be enlarged. The list of models comes from each provider, so new ones appear without updating Flux.

## Long results

The history shows long results cut. Flux now keeps the whole result of the last run of each workflow while it is open:
you can see it, search it, copy it and save it as a file. Expressions always used the whole result, and still do.

## Speed

With a script and a long conversation open, dragging a node was slow and typing lagged. Both stay fluid now, and the
assistant opens at the end of the conversation without loading all of it.

## Fixed

- The next run of a schedule showed the one that had just started.
- An HTTP 419 is explained, instead of appearing as an unknown code.
- **Escape** closes the editor's search or suggestions first, not the window they are in.
- The backdrop behind windows is darker, so they stand out in the dark theme.

## Technical notes

- Redirects are followed by Flux, one at a time. That is what makes it possible to show each step, and to drop the
  credentials and the certificate when the site changes. **Ajustes** can keep the credentials, but never the
  certificate.
- With a client certificate, the connection always uses rustls. Without one, a server that rustls can't talk to gets a
  second try with the system's TLS.
- Private keys in the old encrypted PEM format (`Proc-Type: 4,ENCRYPTED`) aren't supported. The error gives the
  `openssl` command that converts them.
- Whole results are kept in memory, without secrets, and are gone when Flux closes.
- Each access of OAuth 2.0 keeps its secrets in the system keychain. The sign-in happens in your browser and comes back
  to an address on your own computer, with PKCE.

## 4.0.1

In 4.0 the editor started showing the value each field will have. In several cases it got it wrong: it said that
something didn't exist when the workflow could read it without trouble. Your workflows ran as they should; the mistake
was in what the editor told you.

## Valid expressions marked as errors

- **`{{global.timeEmoji}}`**, the clock emoji, was missing from the editor's list. It is back in the suggestions and in
  the preview, with the other eight date and time variables.
- **`{{node.error}}`**, the reason a node failed when the workflow goes on, now shows that reason, or nothing if it
  didn't fail.
- **`{{node.item}}`** inside a **Repetir por cada** (Repeat for each) turned red once the workflow had run. Now it says
  which node to test to see it. The same goes for the results of the loop after testing it on its own.
- What an **agent** fills in when it uses a tool is no longer reported as missing.
- A result too long to show in the app is no longer taken for one without data. When it runs, the workflow uses all
  of it.

## Suggestions where they were missing

- Typing `{{` now suggests data in the phone number of a WhatsApp message, in the cases of a node that chooses a path,
  in the values you pass to another workflow and in default values.
- The workflow's own input data, `{{input.name}}`, appears among the suggestions and under **Datos** (Data). If you
  misspell one, the editor tells you before you run it.
- A number or date field that holds an expression shows it. It used to look empty.
- **Ctrl+K** also finds what is in the menu of the open workflow: its settings, discarding changes, showing it in its
  folder and deleting it.
- The AI assistant knows all the date and time variables. It only knew five.

Coming from 3.1? The big changes are in
[what's new in 4.0](https://github.com/BradMoyetones/flux/releases/tag/v4.0.0). Read "Before you update" there: once
you save a workflow in 4.0, version 3.1.1 can't open it.

## Technical notes

The editor calculates the preview in TypeScript, and the engine resolves expressions in Rust. The list of global
variables was written by hand on both sides, and nothing compared them. Both test suites now read the same file,
`globals.json`, with the value of each variable at three moments. If a variable is missing on one side or gives a
different value, the build fails.

The preview also reads each node's result the way the engine hands it over, which depends on where the reading node
hangs: inside a loop, after it, or as a tool of an agent.

## 4.0.0

Version 3.1 had 6 types of node and one way to start a workflow without you: a schedule, tucked away in its settings.
This version has 28. Most of the work went into three questions that kept coming up: how does a workflow start by
itself, how does it deal with a list or a failure, and how do you fill in a node without knowing its data by heart.

The first part of these notes is about using Flux. The technical notes at the end are for those who
want to know how it works inside or build it themselves.

## Before you update

- **Your workflows open as before.** A schedule becomes a **Horario** (Schedule) node connected to where the workflow
  used to start. Nothing is written until you save.
- **There is no way back for a saved workflow.** Once saved in 4.0, version 3.1.1 and earlier can't open it. If you
  share workflows, update Flux on every computer, or keep a copy.

## What starts a workflow

The start of a workflow is now a node you can see on the canvas, and a workflow can have several. Each one runs only
what hangs from it.

- **Horario** (Schedule): choose every how many minutes, hours, days, weeks or months. Flux writes it back as a
  sentence, such as "Los lunes y jueves a las 08:00", with the next run. Cron is still there for the cases that need it.
  It can also make up for a run it missed because Flux was closed.
- **Carpeta** (Folder): a file appears, changes or is removed. It waits until the file is complete, so a large copy
  doesn't start the workflow halfway.
- **Mensaje de WhatsApp** (WhatsApp message): from one person, a group or anyone, optionally only with certain words.
  Your own messages never count, so a workflow can't end up answering itself.
- **Correo de Gmail**, **Evento de Calendar**, **Fila nueva en Sheets** and **Archivo nuevo en Drive**: new mail,
  events, rows and files. Flux looks once a minute while it is open.
- **Webhook**: another program calls an address on your computer. To receive calls from the internet you need a tunnel,
  and a short guide next to the address explains two free ways to open one.

A workflow can also ask for data when it starts. You declare what it needs, **Ejecutar** (Run) asks for it, and each
schedule keeps its own values.

## Lists, branches and failures

- **Repetir por cada** (Repeat for each) runs a branch once per item of a list and then goes on with all the results.
  You can look at each round in the history, including the one that failed.
- **Según el valor** (By value) has one output per case. Before, that took a chain of **Si / si no** (If / else).
- **Ejecutar otro flujo** (Run another workflow) reuses a workflow as a step and gets its result back.
- Any node can have an output for when it fails, with the reason in `{{node.error}}`. If nothing is connected to it, the
  failure stops the workflow as before, so it never goes unnoticed.
- You choose what happens if a workflow is started while it is already running: skip, wait its turn or run both.

## AI nodes

The assistant from 3.1 helps you build a workflow. These nodes work while it runs, with the same provider and key.

- **IA** (AI) gives a model your data and an instruction, and returns text or named values the next nodes can use.
- **Clasificar** (Classify) reads a text and takes one output per category, with **Otro** (Other) for the rest.
- **Agente** (Agent) gets a goal, and the nodes you connect to **Herramientas** (Tools) are what it can use to reach it.
  Before it uses one that acts outside Flux, it asks you. If you don't answer in time, that counts as a no.

## Connections

Accounts have their own place in **Ajustes → Conexiones** (Settings → Connections). Each service has a page with its
accounts, what it can do and which workflows use it.

- **Google**: Gmail, Calendar, Sheets and Drive, to send and search mail, create events, read and write rows, and move
  files. You sign in with a Google Cloud client of your own, which is free, and Flux walks you through creating it. It
  is an extra step, but Google has to review an app before it can read other people's mail, and a client that only you
  use doesn't need that review.
- **MCP servers**: many services publish their tools this way. Connect one by its address, with a key or your account,
  or start one that is installed on your computer. You decide tool by tool whether an agent can use it freely, has to
  ask or can't use it at all.
- A node whose account isn't connected on this computer says so on its card, instead of failing in the middle of a run.

## Your own code

When no node does what you need, write it. **Script** runs Python or JavaScript, with packages, and turns the parameters
of your `main` function into fields. **Programa** (Program) runs any command.

Neither one runs until you allow that exact code on that computer. If the code changes, or the workflow comes from
someone else, Flux asks again. The assistant can write a script for you, but it can't allow it.

## The editor

- Connect nodes from any side, drop a line on the empty canvas to add what comes next, or insert a node in the middle of
  a connection. **Ordenar** (Tidy) lays out the whole workflow.
- Notes and groups, to explain a workflow or keep parts of it together.
- `Ctrl+F` finds a node by its name or by something it uses, such as an address.
- In a small window the node list shrinks to icons and the bottom panel makes room for what you open.
- When tabs don't fit, a menu lists all of them and marks the ones with unsaved changes.

### Filling in a node

You used to have to remember that a value was called `{{http_1.data.body.total}}`. Now you type `{{` and the field suggests
what the earlier nodes returned. Below, it shows the value it will have. **Datos** (Data) opens the same thing as a tree
to pick from.

**Probar** (Test) no longer runs a node that is missing something. It takes you to the field.

## Command palette and shortcuts

`Ctrl+K` (`⌘K` on a Mac), or the magnifying glass in the top bar, opens a search over everything you can do from where
you are: actions, workflows, nodes to add and settings. Each action shows its shortcut, so you pick them up as you go.

`F1` lists every shortcut in **Ajustes → Atajos** (Settings → Shortcuts). New ones: `Ctrl+1` to `Ctrl+9` for tabs, and on
the canvas `Ctrl+A` to select everything, `1` to see the whole workflow, `0` for 100 % and `+` and `-` to zoom.

## Other changes

### Assistant

- When a model is saturated, out of quota or rejects the key, the chat says which one it is and what to do. It retries
  what fixes itself, and lets you go on with another model without losing the conversation.
- With Gemini you can read its reasoning while it works, instead of only "Trabajando…".
- The cards that show what it did use plain words. The technical name is in the detail.

### Improved

- Clicking a desktop notification opens the run it is about, on the node that stopped it.
- Quiet hours for notifications have a start and an end you can change.
- Errors in expressions say what is there: "«pedidos» is not here, it is in «body.pedidos»".
- A new workflow starts with its name ready to type.
- The welcome guide is shorter and says what Flux is for.

### Fixed

- Gemini's tool calls were dropped or rejected, so the assistant stopped halfway.
- **Probar conexión** (Test connection) said yes to models your plan can't use. It now asks the chosen model.
- A workflow stayed paused after you fixed what had stopped it.
- A workflow whose file no longer existed couldn't be removed from the list.
- Deleting a workflow could leave its unsaved changes behind, and they came back in a new one with the same name.
- The node list got wider each time you resized the window.
- On Windows and Linux, the assistant told you to press `⌘S`.

## Known limits

- Schedules, folders, messages and webhooks only work while Flux is open. It can stay in the system tray.
- The Google nodes were tested against a simulated Google, not with a real account yet. If something fails when you
  connect yours, please [open an issue](https://github.com/BradMoyetones/flux/issues).
- WhatsApp messages with files start the workflow, but the file isn't downloaded.
- Webhooks accept JSON, forms and text up to 16 MB, not files.

## Technical notes

### File format

Workflows are saved with `schemaVersion: 3`: triggers are nodes, and workflows carry their inputs, notes and overlap
policy. Older files and unsaved drafts are migrated when they open. Each node type now has a version of its own, so a
change in what one node stores no longer needs a migration of the whole file. A node saved by a newer Flux keeps the
workflow closed with a message, instead of opening it with data missing.

### Engine

- The outputs of a node depend on its configuration, not only on its type (failure path, cases, categories). A plugin
  declares it with `outputs_from`, and the editor needs no changes for a new node.
- A node can run the branches that hang from it on demand. Loops and agent tools are both built on that, which is why
  the uses of a tool show up in the history as rounds.
- The history keeps the first 100 rounds of each node and then only the ones that fail, up to 500.
- A workflow can't call itself, directly or through others. Stopping the parent stops the child.

### Triggers

- Folders are polled every few seconds instead of relying on system events, which get lost on network drives. A file
  counts when two checks in a row find it the same and, on Windows, nobody has it open for writing.
- Webhooks are served with `hyper` on `127.0.0.1:47800/webhook/<token>`. They answer 202 as soon as the run starts, and
  404, 405, 413 or 429 when it can't.
- WhatsApp replies are capped at 20 messages per minute and chat, to stop two bots answering each other.

### AI

`IA` and `Clasificar` request schema-constrained output and validate the answer again, because not every provider honors
the schema. Provider errors are classified and retried in one place, shared by the assistant and the nodes.

### Security

- Google sign-in uses PKCE with a loopback redirect. Refresh tokens and client secrets are in the system keychain, and
  access tokens only in memory. Sheets values are written as text, so incoming data can't run as a formula.
- MCP uses `rmcp` 3, over HTTP (OAuth 2.1 with dynamic client registration) or as a child process. Child processes get a
  minimal environment, no console window, and are killed as a group.
- Permission for scripts, programs and local MCP servers is a SHA-256 of what runs, stored in SQLite on each computer.
  It doesn't travel with the workflow.
- Script code, commands and folders are never interpolated, so data from outside can't change what runs. Programs start
  without a shell.
- `uv` and `Deno` are used from the `PATH`, or downloaded once and checked against their published SHA-256.

### Interface

- React Flow 13. The layout uses `dagre`, expression fields use CodeMirror 6, and the palette uses `cmdk`.
- The workflow store, close to 800 lines, is split into state, history, drafts, edits, runs and files.
- Shortcuts live in `shared/shortcuts.ts`. It replaces four `keydown` listeners and about twenty labels typed by hand,
  and the palette reads from it which ones apply on the open screen.
- The theme is kept only by `next-themes` and applied before the first paint, also on the loading screen.

## 3.1.1

## Dialogs on macOS

On macOS, dialogs such as confirmations and **Cuentas de WhatsApp** (WhatsApp accounts) stretched to the full height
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
