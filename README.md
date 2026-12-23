<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/logo-dark.svg" />
    <img src="apps/desktop/public/app-icon.svg" alt="" width="140" height="140" />
  </picture>
  <h1>Flux</h1>
</div>

> [!NOTE]
> Flux is a desktop workflow automation engine built with Tauri (Rust + React). You create, run and schedule workflows on your own computer, with no cloud infrastructure.

Flux is a native, lightweight alternative to platforms like n8n or Make.com. It chains HTTP requests, data transformations and external services, and passes the data from each step to the next. The interface is only in Spanish for now.

## Getting started

You need [Node.js](https://nodejs.org) 22 or later, [pnpm](https://pnpm.io), [Rust](https://rustup.rs), [Go](https://go.dev/dl/) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```bash
pnpm install

pnpm sidecar   # builds the WhatsApp process: the first time and whenever its code changes
pnpm tauri
```

You don't need a C compiler: the SQLite library is written in Go.

| Command | What it does |
| --- | --- |
| `pnpm tauri` | Opens the app in development mode |
| `pnpm typecheck` | Checks the types of every package |
| `pnpm test` | Runs the interface tests |
| `cargo test --lib` | Rust tests, from `apps/desktop/src-tauri` |
| `go test ./...` | Sidecar tests, from `apps/desktop/src-tauri/sidecar` |
| `pnpm format` | Formats the code |

## Structure

```text
apps/desktop/
├── src/                  # Interface (React)
│   ├── modules/          # One folder per feature: flows, home, settings, whatsapp…
│   ├── shared/           # State, tabs and common utilities
│   ├── components/       # Window structure: title bar, tabs…
│   └── ui/               # Styles and visual hooks
└── src-tauri/
    ├── src/              # Engine (Rust)
    └── sidecar/          # WhatsApp connection (Go)
packages/
├── api/                  # @flux/api: typed calls from the interface to Rust
└── ui/                   # @flux/ui: shadcn components
```

Packages export their source code, so there is nothing to build before using them.

## Interface

- **Dependencies:** a module can import from `shared/`, but `shared/` never imports from modules.
- **New screens:** create them in `modules/<feature>/ui/screens/` and register them in `shared/router/route-meta.ts` (path, title and icon) and `shared/router/tab-views.tsx` (component).
- **Tabs:** opening something that is already open goes to its tab instead of duplicating it.
- **Files:** lowercase with hyphens, for example `my-component.tsx`.
- **Imports:** use the `@/` alias instead of long relative paths.

## Engine

A workflow is a `.flux` file (JSON) with nodes and connections. Each node receives data from the previous ones through expressions such as `{{http_1.data.body.total}}`.

```mermaid
graph LR
    A[Manual or scheduled] --> B[HTTP]
    B -->|"{{http_1.data.body}}"| C[Extract]
    C -->|"{{extract_1.data.value}}"| D[If / else]
    D -->|Yes| E[WhatsApp]
```

| Folder in `src-tauri/src/` | Contents |
| --- | --- |
| `commands/` | Commands the interface can call |
| `engine/` | The engine: runs a workflow, resolves `{{ }}` and defines how a node is described. It knows nothing about Tauri |
| `core/` | Runs in progress, console and system tray |
| `plugins/` | One node per file or folder; each one implements `NodePlugin` |
| `services/` | Scheduler, WhatsApp accounts, OAuth 2.0 accesses, variables, notifications and autostart |
| `storage/` | Settings, secrets in the system keychain, `.flux` files and history in SQLite |
| `models/` | The `.flux` format, with its version and migrations |

To add a node, implement `NodePlugin` in `plugins/`, describe its fields in `spec()` and register it in `build_registry()`. The interface draws the card and the form from that description. Only a field with its own control, such as the WhatsApp group picker, needs a component in `src/modules/flows/plugins/`. The engine gives every node retries and the option to continue after a failure.

**Probar** (Test) runs a single node with the results and cookies left by the previous ones. **Ejecuciones** (Runs) keeps what each node received and returned, for 30 days and up to 200 runs per workflow. Secrets are masked, but a password typed directly into a node stays visible, just as it does in the file.

A flow can also ask for values when it starts (**Datos de entrada**, flow inputs), read with `{{input.name}}`. Running it by hand asks for them, and each schedule keeps its own.

Don't type passwords into a node, because they are stored in the `.flux` file. Create a secret variable in **Ajustes → Variables** (Settings) and use `{{vars.name}}`. Its value is kept in the system keychain.

## WhatsApp

A single Go process, based on [whatsmeow](https://github.com/tulir/whatsmeow), serves every account. It talks to Rust over standard input and output, one JSON line per message, and opens no ports. The protocol is described in `sidecar/main.go`.

> [!WARNING]
> whatsmeow is not an official client. WhatsApp may suspend accounts that send many messages or write to strangers.

## AI assistant

The assistant builds and fixes workflows from the chat column in the editor. It works with Anthropic, OpenRouter, Google Gemini, a local server (Ollama or LM Studio) or Claude Code with the person's own plan.

- **Keys** are stored in the system keychain and never reach the interface: requests go out through a Rust proxy (`services/ai/proxy.rs`) that adds the key of each provider.
- **Tools** are the same for every provider and live in `src/modules/ai/core/tools/`. They change the flow through its store, so a whole reply is one undo step.
- **Permissions:** Manual (the default) asks before changing or running anything, Accept edits only asks to run, save or delete, and Autonomous asks for nothing (`src/modules/ai/core/permissions.ts`).
- **Claude Code** runs as `claude -p` with its own tools turned off. Flux's tools reach it through an MCP server on `127.0.0.1` that only Flux's bridge process can use (`services/ai/claude_code/`).
- **Conversations** are saved per workflow in SQLite (`ai_chats`), with what the model needs to continue them.
- Everything the model reads (system prompt, tool descriptions and results) is in English; the interface is in Spanish.

## License

Flux is distributed under [GPL-3.0](LICENSE).

Made with ❤️ by Brad
