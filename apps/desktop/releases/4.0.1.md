---
title: Flux 4.0.1
description: The editor no longer marks valid expressions as errors, and suggests data in the fields that were missing it.
version: v4.0.1
date: "2026-12-21"
highlights:
  - title: Valid expressions are no longer errors
    text: timeEmoji and other data the editor did not recognize show their value again.
    to: valid-expressions-marked-as-errors
  - title: Suggestions where they were missing
    text: Phone numbers, cases, input data and the values you pass to another workflow.
    to: suggestions-where-they-were-missing
---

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
