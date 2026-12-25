---
title: Flux 4.1.1
description: After an update, Flux opens in front of you instead of staying hidden in the tray.
version: v4.1.1
date: "2026-12-25"
highlights:
  - title: Flux comes back after an update
    text: The window opens in front, with these notes, even if Flux had started with your computer.
    to: fixed
---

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
