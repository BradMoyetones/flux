import { Channel, invoke } from '@tauri-apps/api/core';
import type { AiProvider } from '../types';

type BodyEvent = { type: 'chunk'; text: string } | { type: 'end' } | { type: 'error'; message: string };

interface Head {
  status: number;
  headers: [string, string][];
}

export const ai = {
  /** Los proveedores con key guardada. La key nunca llega a la interfaz. */
  keys: () => invoke<AiProvider[]>('cmd_ai_keys'),
  saveKey: (provider: AiProvider, key: string) => invoke<AiProvider[]>('cmd_ai_save_key', { provider, key }),
  deleteKey: (provider: AiProvider) => invoke<AiProvider[]>('cmd_ai_delete_key', { provider }),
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
