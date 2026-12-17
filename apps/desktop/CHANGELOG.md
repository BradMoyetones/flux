# flux

## 3.0.0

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
