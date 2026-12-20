import type { AiConfig } from '@flux/api';
import { runTurn, type TurnOptions } from './agent';
import { claudeCodeConversation } from './claude-code';
import { createSession, type SessionOptions } from './model';

/** Una conversación con el asistente, sea por la API de un proveedor o por Claude Code. */
export interface Conversation {
    /** Manda lo que escribió la persona y sigue hasta que el modelo termina. Sin texto, retoma la vuelta que falló. */
    turn(text: string | undefined, options: TurnOptions): Promise<void>;
    /** Lo que recuerda el modelo, para guardarlo y seguir con `SessionOptions.history`. */
    history(): unknown;
}

export function createConversation(config: AiConfig, options: SessionOptions): Conversation {
    // Claude Code lleva su propio bucle de herramientas; con una API, lo lleva `runTurn`.
    if (config.provider === 'claudeCode') return claudeCodeConversation(options);
    const session = createSession(config, options);
    return { turn: (text, turn) => runTurn(text, { ...turn, session }), history: () => session.history() };
}
