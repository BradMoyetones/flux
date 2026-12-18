---
title: Flux 3.0
description: A new interface, steadier WhatsApp, nodes that make decisions and a history that explains every step.
version: v3.0.0
date: "2026-12-17"
highlights:
  - title: A real desktop interface
    text: A more compact window, with tabs, shortcuts and menus where you need them.
    to: new-interface
  - title: WhatsApp connects again
    text: Several accounts at once, and the exact reason when one disconnects.
    to: whatsapp
  - title: Workflows that decide
    text: Extract a value, compare it, wait, or carry on when something fails.
    to: new-nodes
  - title: Passwords kept safe
    text: Store them as secret variables in your system keychain.
    to: secret-variables
---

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
