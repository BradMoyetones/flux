import { createStore, useStore, type StoreApi } from 'zustand';
import { useTabId } from '@/shared/state/tab-context';
import { onTabClosed } from '@/shared/state/tabs';
import type { Conversation } from '../core/conversation';
import type { Usage } from '../core/model';
import type { Approval } from '../core/tools';
import type { ChatItem } from '../core/transcript';

/** La conversación con el asistente de una pestaña. Vive en memoria mientras la pestaña esté abierta. */
export interface ChatState {
    items: ChatItem[];
    draft: string;
    /** Los nodos (por id) que van como contexto en el próximo mensaje. */
    mentions: string[];
    /** Sube cada vez que algo pide poner el foco en el campo de texto. */
    focus: number;
    /** Lo que ocupó la última respuesta: cuánto contexto se ha usado. */
    usage?: Usage;
    /** Permisos dados con «Siempre en este flujo». */
    allowed: Approval[];
    running: boolean;
}

/** Lo que no se pinta: la conversación del modelo y cómo pararla. */
export interface ChatRuntime {
    conversation?: Conversation;
    /** Proveedor, modelo y servidor de `conversation`: si cambian, hace falta otra. */
    conversationKey?: string;
    controller?: AbortController;
    /** El permiso que se está pidiendo y cómo contestarlo. */
    pending?: { approval: Approval; resolve: (allowed: boolean) => void };
}

export interface Chat {
    store: StoreApi<ChatState>;
    runtime: ChatRuntime;
}

export const EMPTY_CHAT: Omit<ChatState, 'draft' | 'focus'> = { items: [], mentions: [], allowed: [], running: false };

const chats = new Map<string, Chat>();

/** El chat de una pestaña (se crea al primer acceso). */
export function chatOf(tabId: string): Chat {
    let chat = chats.get(tabId);
    if (!chat) {
        chat = { store: createStore<ChatState>(() => ({ ...EMPTY_CHAT, draft: '', focus: 0 })), runtime: {} };
        chats.set(tabId, chat);
    }
    return chat;
}

// Al cerrar la pestaña se corta lo que esté haciendo y se olvida la conversación.
onTabClosed((tabId) => {
    const runtime = chats.get(tabId)?.runtime;
    runtime?.pending?.resolve(false);
    runtime?.controller?.abort();
    chats.delete(tabId);
});

/** El chat de la pestaña actual. */
export function useChat<T>(selector: (state: ChatState) => T): T {
    return useStore(chatOf(useTabId()).store, selector);
}
