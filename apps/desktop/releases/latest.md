---
title: Flux 3.0
description: Interfaz nueva, WhatsApp más estable, nodos que deciden y un historial que explica qué pasó en cada paso.
version: v3.0.0
date: "2026-12-17"
highlights:
  - title: Una interfaz de escritorio
    text: Todo en una ventana más compacta, con pestañas, atajos y menús donde los necesitas.
    to: interfaz-nueva
  - title: WhatsApp vuelve a conectar
    text: Varias cuentas a la vez y el motivo exacto cuando una se desconecta.
    to: whatsapp
  - title: Flujos que deciden
    text: Extrae un dato, compara, espera o sigue por otro camino si algo falla.
    to: nodos-nuevos
  - title: Contraseñas a salvo
    text: Guárdalas como variables secretas en el llavero de tu sistema.
    to: variables-secretas
---

## Antes de actualizar

Tus flujos se abren igual y hacen lo mismo. Al guardarlos pasan al formato nuevo, que las versiones anteriores no
entienden. Si compartes flujos, actualiza Flux en todos los equipos.

## Interfaz nueva

La lista muestra cuándo se ejecuta cada flujo y cómo terminó la última vez. En el editor, los nodos están a la
izquierda, sus ajustes a la derecha, y las ejecuciones y la consola abajo.

Un flujo programado tiene un interruptor **Activo** para pausarlo sin borrar su horario. Si acabas de programarlo, se
activa al guardar.

## WhatsApp

Flux volvió a conectar con WhatsApp y ahora atiende todas tus cuentas con un solo proceso. Cada cuenta dice si está
conectada, reconectando o cerrada, y por qué. Antes de enviar, espera la reconexión y comprueba que el número tenga
WhatsApp.

## Nodos nuevos

- **Extraer** saca un dato de una página o de una respuesta.
- **Si / si no** elige un camino según una condición.
- **Asignar datos** prepara valores para los nodos siguientes.
- **Esperar** hace una pausa.

Cualquier nodo puede reintentar, o dejar que el flujo continúe si falla. Con **Probar** ejecutas uno solo, con los
datos que dejaron los anteriores.

El nodo HTTP mantiene la sesión entre peticiones, envía archivos y se puede crear pegando un comando `cURL`:

```bash
curl https://ejemplo.com/api/visitas -H "Accept: application/json"
```

## Variables secretas

En **Ajustes → Variables** puedes crear variables y marcarlas como secretas. Su valor se guarda en el llavero del
sistema y sale tapado en el historial y en la consola. Úsalas en cualquier campo:

```json
{ "usuario": "ana", "clave": "{{vars.clave_portal}}" }
```

## Cambios

### Nuevo

- Historial con lo que recibió y devolvió cada nodo.
- Duplicar nodos, y un menú con clic derecho en flujos, nodos y pestañas.
- Pestañas que se reordenan y atajos de teclado.
- Logo nuevo.

### Mejorado

- Los ajustes quedan en seis secciones.
- Al renombrar un nodo se actualizan las expresiones que lo usan.
- Si un archivo está dañado, se abre lo que se pueda leer y se guarda una copia antes de reemplazarlo.
- Flux usa la licencia GPL-3.0.

### Corregido

- Crear un flujo ya no reemplaza otro con el mismo nombre, y al eliminarlo va a la papelera.
- Las conexiones conservan su punto de salida al guardar.
- Un ciclo o un error inesperado termina la ejecución con un mensaje, en vez de dejarla colgada.

### Seguridad

- El proceso de WhatsApp ya no abre ningún puerto en tu equipo.
- La ventana solo tiene los permisos que usa.
