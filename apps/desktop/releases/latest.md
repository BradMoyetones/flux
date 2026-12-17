---
title: Cada ejecución queda guardada
description: Flux recuerda qué pasó en cada flujo, respeta tu zona horaria y puede arrancar con el sistema.
version: v2.2.2
date: "2026-10-14"
highlights:
  - title: Historial en tu equipo
    text: El resultado de cada nodo se guarda y se puede consultar después.
    to: historial-de-ejecuciones
  - title: Zonas horarias
    text: Los flujos programados se ejecutan a la hora del lugar que elijas.
    to: zonas-horarias
  - title: Inicio con el sistema
    text: Flux arranca al iniciar sesión y tus flujos siguen activos.
    to: inicio-con-el-sistema
---

## Historial de ejecuciones

Cada ejecución, con el estado, la duración y la salida de sus nodos, se guarda en una base de datos SQLite dentro de tu
equipo. Puedes revisar qué pasó aunque hayas cerrado la app.

## Zonas horarias

Los flujos programados respetan la zona horaria que configures, aunque tu equipo esté en otra.

## Inicio con el sistema

Flux puede arrancar en segundo plano al iniciar sesión. Se activa en los ajustes.

## Cambios

### Nuevo

- Historial de ejecuciones guardado en SQLite.
- Zona horaria por defecto y por flujo.
- Opción para abrir Flux al iniciar sesión.

### Mejorado

- Cada pestaña tiene su propio estado: se puede trabajar en varios flujos a la vez sin que se mezclen.
- Cerrar o cambiar de pestaña libera la memoria que usaba.
- Las versiones se publican con un asistente y se compilan para macOS, Windows y Linux.

### Corregido

- Las versiones de los plugins de Tauri en Rust y en npm vuelven a coincidir.
- Referencias de tipos entre los paquetes del repositorio.
