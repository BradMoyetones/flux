import type { AiConfig, AiEffort } from '@flux/api';
import type { ToolContext } from './tools';
import { createConversation } from './conversation';

const SYSTEM = `You name chat conversations. Reply with only a short title (2 to 6 words) for the conversation that starts with the person's message. Write it in the language of the message, without quotes or a final period.`;

const MAX = 80;

/** El título de respaldo: el primer mensaje, en una línea y recortado. */
export function fallbackTitle(text: string): string {
    const line = text.replace(/\s+/g, ' ').trim();
    return line.length > MAX ? `${line.slice(0, MAX - 1)}…` : line;
}

/** Lo que contestó el modelo, sin comillas ni punto final. Vacío si no sirve. */
export function cleanTitle(reply: string): string {
    const line = reply.trim().split('\n')[0] ?? '';
    return fallbackTitle(line.replace(/^["'«“`*#\s]+|["'»”`*\s.]+$/g, ''));
}

/**
 * Pide el título al mismo proveedor y modelo de la conversación, sin herramientas y pensando lo
 * menos posible. Falla si el modelo falla o no contesta nada útil.
 */
export async function askTitle(
    config: AiConfig,
    model: string,
    text: string,
    effort: AiEffort | undefined,
    signal: AbortSignal
): Promise<string> {
    const conversation = createConversation(config, { model, system: SYSTEM, tools: [], effort: () => effort });
    let reply = '';
    await conversation.turn(text, {
        tools: [],
        // Sin herramientas no hay nada que tocar en el lienzo.
        ctx: {} as ToolContext,
        approve: async () => false,
        emit: (event) => {
            if (event.type === 'text') reply += event.delta;
            if (event.type === 'restart') reply = '';
        },
        signal,
    });
    const title = cleanTitle(reply);
    if (!title) throw new Error('The model gave no title');
    return title;
}
