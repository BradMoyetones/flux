import { Channel, invoke } from '@tauri-apps/api/core';
import type { AiChat, AiChatSummary, AiEffort, AiProvider, ClaudeCodeModel, ClaudeCodeStatus } from '../types';

type BodyEvent = { type: 'chunk'; text: string } | { type: 'end' } | { type: 'error'; message: string };

interface Head {
  status: number;
  headers: [string, string][];
}

/** Una línea de `claude -p --output-format stream-json`, o una herramienta de Flux que pide. */
export type ClaudeCodeEvent =
  | { type: 'line'; text: string }
  | { type: 'toolCall'; callId: string; name: string; input: unknown };

export interface ClaudeCodeRun {
  id: string;
  prompt: string;
  system: string;
  model?: string;
  effort?: AiEffort;
  /** La sesión de Claude Code a continuar. */
  resume?: string;
  tools: { name: string; description: string; inputSchema: Record<string, unknown> }[];
}

export const ai = {
  /** Los proveedores con key guardada. La key nunca llega a la interfaz. */
  keys: () => invoke<AiProvider[]>('cmd_ai_keys'),
  saveKey: (provider: AiProvider, key: string) => invoke<AiProvider[]>('cmd_ai_save_key', { provider, key }),
  deleteKey: (provider: AiProvider) => invoke<AiProvider[]>('cmd_ai_delete_key', { provider }),
  /** Claude Code con la sesión de la persona: no pasa por el proxy ni usa keys de Flux. */
  claudeCode: {
    status: () => invoke<ClaudeCodeStatus>('cmd_claude_code_status'),
    /** Los modelos que ofrece. Preguntarlo no gasta del plan. */
    models: () => invoke<ClaudeCodeModel[]>('cmd_claude_code_models'),
    /** Termina cuando Claude Code acaba de responder; lo que va diciendo llega a `onEvent`. */
    run: (request: ClaudeCodeRun, onEvent: (event: ClaudeCodeEvent) => void) => {
      const events = new Channel<ClaudeCodeEvent>();
      events.onmessage = onEvent;
      return invoke<{ code: number | null; stderr: string }>('cmd_claude_code_run', { request, events });
    },
    toolResult: (runId: string, callId: string, content: string, isError: boolean) =>
      invoke<void>('cmd_claude_code_tool_result', { runId, callId, content, isError }),
    stop: (runId: string) => invoke<void>('cmd_claude_code_stop', { runId }),
  },
  /** Las conversaciones guardadas, por flujo. */
  chats: {
    /** La última usada primero, de `limit` en `limit`. */
    list: (workflowId: string, limit: number, offset = 0) =>
      invoke<AiChatSummary[]>('cmd_ai_chats', { workflowId, limit, offset }),
    get: (id: string) => invoke<AiChat | null>('cmd_ai_chat', { id }),
    save: (chat: AiChat) => invoke<void>('cmd_ai_save_chat', { chat }),
    remove: (id: string) => invoke<void>('cmd_ai_delete_chat', { id }),
  },
  /** Un `fetch` para los SDK de IA: la llamada sale desde Rust, que le pone la key del proveedor. */
  fetchFor:
    (provider: AiProvider): typeof fetch =>
    (input, init) =>
      proxyFetch(provider, new Request(input, init)),
};

async function proxyFetch(provider: AiProvider, request: Request): Promise<Response> {
  const { signal } = request;
  signal.throwIfAborted();
  const id = crypto.randomUUID();
  const abort = () => void invoke('cmd_ai_abort', { id });
  const encoder = new TextEncoder();

  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => void (controller = c), cancel: abort });
  // Escribir en un cuerpo ya cerrado o cancelado no hace nada.
  const settle = (write: () => void) => {
    try {
      write();
    } catch {
      /* ya cerrado */
    }
  };

  const channel = new Channel<BodyEvent>();
  channel.onmessage = (event) => {
    if (event.type === 'chunk') settle(() => controller.enqueue(encoder.encode(event.text)));
    else if (event.type === 'end') settle(() => controller.close());
    else settle(() => controller.error(new TypeError(event.message)));
  };
  signal.addEventListener(
    'abort',
    () => {
      abort();
      settle(() => controller.error(signal.reason));
    },
    { once: true },
  );

  const head = await invoke<Head>('cmd_ai_fetch', {
    request: {
      id,
      provider,
      url: request.url,
      method: request.method,
      headers: [...request.headers],
      body: request.body ? await request.text() : null,
    },
    body: channel,
  }).catch((error: { message?: string }) => {
    // Como `fetch`: un fallo de red es un TypeError, y una cancelación, el motivo de la señal.
    throw signal.aborted ? signal.reason : new TypeError(error?.message ?? String(error));
  });
  return new Response(body, { status: head.status, headers: head.headers });
}
