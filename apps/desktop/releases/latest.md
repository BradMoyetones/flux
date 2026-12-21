---
title: Flux 4.0
description: Workflows that start on their own, loops, AI nodes, Google, MCP servers and your own scripts, with a reworked editor.
version: v4.0.0
date: "2026-12-21"
highlights:
  - title: More ways to start
    text: A file, a WhatsApp message, an email, a calendar event or a web request can start a workflow.
    to: what-starts-a-workflow
  - title: AI inside the workflow
    text: Ask a model for data, sort texts into categories, or give an agent a goal and tools.
    to: ai-nodes
  - title: Google, MCP and scripts
    text: Connect your accounts and tool servers, or write the step yourself in Python or JavaScript.
    to: connections
  - title: Write expressions without guessing
    text: Fields suggest the data of earlier nodes and show the value they will have.
    to: filling-in-a-node
  - title: Everything one search away
    text: Ctrl+K finds any action, workflow, node or setting.
    to: command-palette-and-shortcuts
---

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
