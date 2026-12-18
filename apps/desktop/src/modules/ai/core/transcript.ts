import type { AgentEvent } from './agent';
import type { Approval, FieldDiff } from './tools';

/**
 * Lo que se ve en el chat, armado a partir de lo que cuenta el agente. Funciones puras: el store
 * del chat solo las aplica.
 */

export type ToolState = 'writing' | 'running' | 'approval' | 'done' | 'error' | 'denied';

export type ChatItem =
    /** `nodes`: los nombres de los nodos que mencionó. */
    | { kind: 'user'; id: string; text: string; nodes: string[] }
    | { kind: 'text'; id: string; text: string }
    /** Sin `ms`, sigue pensando. */
    | { kind: 'thinking'; id: string; text: string; startedAt: number; ms?: number }
    | {
          kind: 'tool';
          id: string;
          callId: string;
          name: string;
          title: string;
          state: ToolState;
          /** El permiso que espera, mientras `state` es `approval`. */
          approval?: Approval;
          input?: unknown;
          result?: string;
          diff?: FieldDiff[];
      }
    /** Lo que cambió en el lienzo en una vuelta: las huellas de antes y después y qué se hizo. */
    /** Sin huellas en una conversación reabierta: ya no hay con qué deshacerla desde aquí. */
    | { kind: 'checkpoint'; id: string; before?: string; after?: string; changes: string[] }
    | { kind: 'notice'; id: string; tone: 'info' | 'error'; text: string };

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>;

const uid = () => crypto.randomUUID();

export const userItem = (text: string, nodes: string[]): ChatItem => ({ kind: 'user', id: uid(), text, nodes });
export const noticeItem = (tone: 'info' | 'error', text: string): ChatItem => ({ kind: 'notice', id: uid(), tone, text });
export const checkpointItem = (before: string, after: string, changes: string[]): ChatItem => ({
    kind: 'checkpoint',
    id: uid(),
    before,
    after,
    changes,
});

const STOPPED = {
    cut: 'La respuesta se cortó por larga. Pídeme que siga si hace falta.',
    refused: 'El modelo no quiso seguir con esta petición.',
    limit: 'Paré tras muchos pasos seguidos. Dime si sigo.',
};

/** Añade lo que contó el agente. El uso de tokens no se ve aquí: lo guarda el store. */
export function applyEvent(items: ChatItem[], event: AgentEvent, now = Date.now()): ChatItem[] {
    if (event.type === 'usage') return items;
    const list = event.type === 'thinking' ? items : endThinking(items, now);
    const last = list.at(-1);
    switch (event.type) {
        case 'text':
            return last?.kind === 'text'
                ? [...list.slice(0, -1), { ...last, text: last.text + event.delta }]
                : [...list, { kind: 'text', id: uid(), text: event.delta }];
        case 'thinking':
            return last?.kind === 'thinking' && last.ms === undefined
                ? [...list.slice(0, -1), { ...last, text: last.text + event.delta }]
                : [...list, { kind: 'thinking', id: uid(), text: event.delta, startedAt: now }];
        case 'tool-start':
            return [...list, toolItem(event.id, event.name, 'writing')];
        case 'tool-call': {
            const call = { name: event.name, title: event.title, input: event.input, state: 'running' as const };
            return findTool(list, event.id)
                ? patchTool(list, event.id, call)
                : [...list, { ...toolItem(event.id, event.name, 'running'), ...call }];
        }
        case 'tool-done':
            return patchTool(list, event.id, {
                state: event.ok ? 'done' : event.denied ? 'denied' : 'error',
                result: event.content,
                diff: event.diff,
            });
        case 'restart':
            return dropReply(list);
        case 'stopped':
            return [...list, noticeItem('info', STOPPED[event.reason])];
    }
}

/** Lo último ya enseña que trabaja: llega texto, piensa o una herramienta está en marcha. */
export function showsProgress(items: ChatItem[]): boolean {
    const last = items.at(-1);
    if (last?.kind === 'text') return true;
    if (last?.kind === 'thinking') return last.ms === undefined;
    return last?.kind === 'tool' && (last.state === 'writing' || last.state === 'running' || last.state === 'approval');
}

/** Cierra la vuelta: lo que quedó a medias ya no va a terminar. */
export function endTurn(items: ChatItem[], now = Date.now()): ChatItem[] {
    return endThinking(items, now).flatMap((item): ChatItem[] => {
        if (item.kind !== 'tool') return [item];
        if (item.state === 'writing') return [];
        if (item.state === 'running' || item.state === 'approval') {
            return [{ ...item, state: 'error', approval: undefined, result: 'Se detuvo antes de terminar' }];
        }
        return [item];
    });
}

export function patchTool(items: ChatItem[], callId: string, patch: Partial<ToolItem>): ChatItem[] {
    const target = findTool(items, callId);
    return items.map((item): ChatItem => (target && item === target ? { ...target, ...patch } : item));
}

// La última con ese id: hay modelos locales que repiten ids entre respuestas.
const findTool = (items: ChatItem[], callId: string) =>
    [...items].reverse().find((item): item is ToolItem => item.kind === 'tool' && item.callId === callId);

const toolItem = (callId: string, name: string, state: ToolState): ToolItem => ({
    kind: 'tool',
    id: uid(),
    callId,
    name,
    title: name,
    state,
});

function endThinking(items: ChatItem[], now: number): ChatItem[] {
    const last = items.at(-1);
    if (last?.kind !== 'thinking' || last.ms !== undefined) return items;
    return [...items.slice(0, -1), { ...last, ms: now - last.startedAt }];
}

/** Quita lo que llegó de la respuesta en curso: texto, razonamiento y llamadas sin terminar de escribir. */
function dropReply(items: ChatItem[]): ChatItem[] {
    let end = items.length;
    while (end > 0) {
        const item = items[end - 1];
        const partial = item.kind === 'text' || item.kind === 'thinking' || (item.kind === 'tool' && item.state === 'writing');
        if (!partial) break;
        end--;
    }
    return items.slice(0, end);
}
