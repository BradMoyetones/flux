<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/logo-dark.svg" />
    <img src="apps/desktop/public/app-icon.svg" alt="" width="140" height="140" />
  </picture>
  <h1>Flux</h1>
</div>

> [!NOTE]
> Este proyecto es un motor de automatización y flujos de trabajo (workflows) de escritorio, construido sobre Tauri (Rust + React). Permite la creación, ejecución y orquestación de flujos de trabajo locales sin depender de infraestructuras en la nube.

La arquitectura de la aplicación está diseñada para funcionar como una alternativa nativa y ligera a plataformas como n8n o Make.com. A través de este motor, es posible encadenar peticiones HTTP, transformación de datos y servicios externos de manera secuencial, transportando el contexto y la información dinámicamente entre cada paso.

## Empezar

Necesitas [Node.js](https://nodejs.org) 22 o superior, [pnpm](https://pnpm.io), [Rust](https://rustup.rs), [Go](https://go.dev/dl/) y los [requisitos de Tauri](https://v2.tauri.app/start/prerequisites/) para tu sistema.

```bash
pnpm install

pnpm sidecar   # compila el proceso de WhatsApp: la primera vez y cuando cambie su código
pnpm tauri
```

No hace falta un compilador de C: la librería de SQLite está escrita en Go.

| Comando | Qué hace |
| --- | --- |
| `pnpm tauri` | Abre la app en modo desarrollo |
| `pnpm typecheck` | Comprueba los tipos de todos los paquetes |
| `pnpm test` | Ejecuta los tests de la interfaz |
| `cargo test --lib` | Tests de Rust, desde `apps/desktop/src-tauri` |
| `go test ./...` | Tests del sidecar, desde `apps/desktop/src-tauri/sidecar` |
| `pnpm format` | Formatea el código |

## Estructura

```text
apps/desktop/
├── src/                  # Interfaz (React)
│   ├── modules/          # Una carpeta por funcionalidad: flows, home, settings, whatsapp…
│   ├── shared/           # Estado, pestañas y utilidades comunes
│   ├── components/       # Estructura de la ventana: barra de título, pestañas…
│   └── ui/               # Estilos y hooks visuales
└── src-tauri/
    ├── src/              # Motor (Rust)
    └── sidecar/          # Conexión con WhatsApp (Go)
packages/
├── api/                  # @flux/api: llamadas tipadas de la interfaz a Rust
└── ui/                   # @flux/ui: componentes de shadcn
```

Los paquetes exportan su código fuente, así que no hay que compilarlos antes de usarlos.

## Interfaz

- **Dependencias:** un módulo puede importar de `shared/`, pero `shared/` no importa de los módulos.
- **Pantallas nuevas:** créalas en `modules/<funcionalidad>/ui/screens/` y regístralas en `shared/router/route-meta.ts` (ruta, título e icono) y en `shared/router/tab-views.tsx` (componente).
- **Pestañas:** abrir algo que ya está abierto lleva a su pestaña en vez de duplicarla.
- **Archivos:** en minúsculas y con guiones, por ejemplo `mi-componente.tsx`.
- **Importaciones:** usa el alias `@/` en lugar de rutas relativas largas.

## Motor

Un flujo es un archivo `.flux` (JSON) con nodos y conexiones. Cada nodo recibe los datos de los anteriores mediante variables como `{{http_1.data.body.total}}`.

```mermaid
graph LR
    A[Manual o programado] --> B[HTTP]
    B -->|"{{http_1.data.body}}"| C[Extraer]
    C -->|"{{extract_1.data.value}}"| D[Si / si no]
    D -->|Sí| E[WhatsApp]
```

| Carpeta de `src-tauri/src/` | Contenido |
| --- | --- |
| `commands/` | Comandos que puede llamar la interfaz |
| `engine/` | El motor: ejecuta un flujo, resuelve los `{{ }}` y define cómo se describe un nodo. No conoce Tauri |
| `core/` | Ejecuciones en curso, consola y bandeja del sistema |
| `plugins/` | Un nodo por archivo o carpeta; cada uno implementa `NodePlugin` |
| `services/` | Programador, cuentas de WhatsApp, variables, notificaciones e inicio automático |
| `storage/` | Configuración, secretos en el llavero del sistema, archivos `.flux` e historial en SQLite |
| `models/` | Formato `.flux`, con su versión y sus migraciones |

Para añadir un nodo, implementa `NodePlugin` en `plugins/`, describe sus campos en `spec()` y regístralo en `build_registry()`. La interfaz dibuja la tarjeta y el formulario a partir de esa descripción. Solo un campo con un control propio, como el selector de grupos de WhatsApp, necesita un componente en `src/modules/flows/plugins/`. Los reintentos y «continuar si falla» los pone el motor en todos los nodos.

**Probar** ejecuta un solo nodo con los resultados y las cookies que dejaron los anteriores. **Ejecuciones** guarda qué recibió y qué devolvió cada nodo, durante 30 días y hasta 200 ejecuciones por flujo. Los secretos salen tapados, pero una contraseña escrita directamente en un nodo queda a la vista, igual que en el archivo.

Las contraseñas no deben escribirse en un nodo, porque quedan en el archivo `.flux`: crea una variable secreta en **Ajustes → Variables** y usa `{{vars.nombre}}`. Su valor se guarda en el llavero del sistema.

## WhatsApp

Un solo proceso en Go, basado en [whatsmeow](https://github.com/tulir/whatsmeow), atiende todas las cuentas. Habla con Rust por entrada y salida estándar, con una línea JSON por mensaje, y no abre ningún puerto. El protocolo está descrito en `sidecar/main.go`.

> [!WARNING]
> whatsmeow no es un cliente oficial. WhatsApp puede suspender las cuentas que envían muchos mensajes o escriben a desconocidos.

## Licencia

Flux se distribuye bajo la [GPL-3.0](LICENSE).

Hecho con ❤️ por Brad
