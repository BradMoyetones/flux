---
title: Flux 3.1
description: An assistant that builds and fixes workflows with you, undo in the editor and clearer node results.
version: v3.1.0
date: "2026-12-18"
highlights:
  - title: An assistant in the editor
    text: Describe a task and it builds the workflow with Flux's own nodes.
    to: ai-assistant
  - title: Your model, your plan
    text: Anthropic, OpenRouter, Gemini, a model on your computer or your Claude Code plan.
    to: choose-a-model
  - title: Undo anything
    text: Undo, redo and discard changes to a workflow.
    to: undo-and-redo
  - title: Clearer results
    text: Responses with syntax colors, and HTML shown as a page.
    to: node-results
---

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
