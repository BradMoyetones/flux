# Flux

> [!NOTE]
> Este proyecto es un motor de automatización y flujos de trabajo (workflows) de escritorio, construido sobre Tauri (Rust + React). Permite la creación, ejecución y orquestación de flujos de trabajo locales sin depender de infraestructuras en la nube.

La arquitectura de la aplicación está diseñada para funcionar como una alternativa nativa y ligera a plataformas como n8n o Make.com. A través de este motor, es posible encadenar peticiones HTTP, transformación de datos y servicios externos de manera secuencial, transportando el contexto y la información dinámicamente entre cada paso.

## Empezar

Necesitas [Node.js](https://nodejs.org) 22 o superior, [pnpm](https://pnpm.io), [Rust](https://rustup.rs), [Go](https://go.dev/dl/) y los [requisitos de Tauri](https://v2.tauri.app/start/prerequisites/) para tu sistema.

```bash
pnpm install

# Compila el sidecar de WhatsApp para tu máquina (solo la primera vez o si cambia su código)
cd apps/desktop/src-tauri/sidecar
CGO_ENABLED=0 go build -o "../binaries/whatsapp-sidecar-$(rustc --print host-tuple)" .
cd -

pnpm tauri
```

En Windows, el binario del sidecar debe terminar en `.exe`. No hace falta un compilador de C: la librería de SQLite está escrita en Go.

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
    B -->|"{{http_1.data}}"| C[WhatsApp]
```

| Carpeta de `src-tauri/src/` | Contenido |
| --- | --- |
| `commands/` | Comandos que puede llamar la interfaz |
| `core/` | Ejecución de flujos, variables, eventos y bandeja del sistema |
| `plugins/` | Un nodo por carpeta; cada uno implementa `NodePlugin` |
| `services/` | Programador, cuentas de WhatsApp, notificaciones e inicio automático |
| `storage/` | Configuración, archivos `.flux` e historial en SQLite |
| `models/` | Estructuras de datos de los flujos |

Para añadir un nodo, implementa `NodePlugin` en `plugins/`, regístralo en `build_registry()` y añade su formulario en `src/modules/flows/plugins/`.

## WhatsApp

Un solo proceso en Go, basado en [whatsmeow](https://github.com/tulir/whatsmeow), atiende todas las cuentas. Habla con Rust por entrada y salida estándar, con una línea JSON por mensaje, y no abre ningún puerto. El protocolo está descrito en `sidecar/main.go`.

> [!WARNING]
> whatsmeow no es un cliente oficial. WhatsApp puede suspender las cuentas que envían muchos mensajes o escriben a desconocidos.

## Licencia

Flux se distribuye bajo la [GPL-3.0](LICENSE).

Hecho con ❤️ por Brad
