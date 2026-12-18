import { api, type AiConfig, type NodeSpec } from '@flux/api';
import { arrangeNodes } from '@/modules/flows/core/layout';
import { snapshotOf, type AppNode, type FlowStoreApi } from '@/modules/flows/core/use-flow-store';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import type { AgentEvent, PermissionRequest } from '../core/agent';
import { createConversation, type Conversation } from '../core/conversation';
import { systemPrompt } from '../core/prompt';
import { chosenEffort, chosenModel } from '../core/providers';
import { FLOW_TOOLS, toolSpecs, type ToolContext } from '../core/tools';
import { nodeView } from '../core/tools/shared';
import {
    applyEvent,
    checkpointItem,
    endTurn,
    noticeItem,
    patchTool,
    userItem,
    type ChatItem,
} from '../core/transcript';
import { chatOf, EMPTY_CHAT, type Chat } from './chat-store';
import { modelsOf } from './models-store';

/** Lo que el chat necesita del editor de su pestaña. */
export interface ChatEnv {
    flow: FlowStoreApi;
    specs: NodeSpec[];
    reveal: ToolContext['reveal'];
}

/** Lo que se escribe al preguntar por un nodo que falló. Nunca se envía solo. */
export const ERROR_PROMPT = '¿Por qué falla este nodo y cómo lo arreglo?';

/** Manda lo escrito. Todo lo que cambie la IA en esta vuelta se deshace de una vez. */
export async function send(tabId: string, env: ChatEnv): Promise<void> {
    const chat = chatOf(tabId);
    const { draft, mentions, running } = chat.store.getState();
    const text = draft.trim();
    const config = useUserStore.getState().ai;
    const model = chosenModel(config);
    if (running || !text || !model) return;

    const { flow, specs } = env;
    const conversation = conversationFor(chat, config, model, specs);
    const nodes = mentions.flatMap((id) => flow.getState().nodes.find((n) => n.id === id) ?? []);
    chat.store.setState((s) => ({
        draft: '',
        mentions: [],
        running: true,
        items: [
            ...s.items,
            userItem(
                text,
                nodes.map((n) => n.data.name)
            ),
        ],
    }));

    clearMarks(flow);
    const controller = new AbortController();
    chat.runtime.controller = controller;
    const endStep = flow.getState().beginStep();
    const before = snapshotOf(flow.getState());
    const changes = changeLog(flow, before);
    try {
        await conversation.turn(withMentions(text, nodes, specs), {
            tools: FLOW_TOOLS,
            ctx: { flow, specs, reveal: env.reveal, variables: api.config.listVariables },
            approve: (request) => approve(chat, request),
            emit: (event) => {
                changes.see(event);
                show(chat, event);
            },
            signal: controller.signal,
        });
    } catch (error) {
        if (!controller.signal.aborted) {
            chat.store.setState((s) => ({ items: [...endTurn(s.items), noticeItem('error', errorMessage(error))] }));
        }
    } finally {
        // Lo que añadió en esta vuelta se ordena ya con todas sus conexiones, en el mismo paso de deshacer.
        const added = flow.getState().nodes.filter((n) => n.data.ai === 'new');
        arrangeNodes(
            flow,
            added.map((n) => n.id),
            specs
        );
        endStep();
        chat.runtime.controller = undefined;
        const after = snapshotOf(flow.getState());
        chat.store.setState((s) => ({
            running: false,
            items: [
                ...endTurn(s.items),
                ...(controller.signal.aborted ? [noticeItem('info', 'Detenido.')] : []),
                ...(after !== before ? [checkpointItem(before, after, changes.list)] : []),
            ],
        }));
    }
}

export function stop(tabId: string) {
    const { runtime } = chatOf(tabId);
    runtime.pending?.resolve(false);
    runtime.controller?.abort();
}

/** Contesta al permiso que se está pidiendo. `always`: no vuelve a preguntar en este flujo. */
export function answer(tabId: string, choice: 'allow' | 'always' | 'deny') {
    const chat = chatOf(tabId);
    const pending = chat.runtime.pending;
    if (!pending) return;
    if (choice === 'always') chat.store.setState((s) => ({ allowed: [...s.allowed, pending.approval] }));
    pending.resolve(choice !== 'deny');
}

/**
 * Añade el nodo como contexto y lleva el foco al chat, sin enviar nada. Si el nodo falló y no hay
 * nada escrito, deja escrita la pregunta de siempre.
 */
export function mention(tabId: string, node: AppNode) {
    chatOf(tabId).store.setState((s) => ({
        mentions: s.mentions.includes(node.id) ? s.mentions : [...s.mentions, node.id],
        draft: (node.data.status === 'error' || node.data.error) && !s.draft.trim() ? ERROR_PROMPT : s.draft,
        focus: s.focus + 1,
    }));
}

export function unmention(tabId: string, nodeId: string) {
    chatOf(tabId).store.setState((s) => ({ mentions: s.mentions.filter((id) => id !== nodeId) }));
}

export function setDraft(tabId: string, draft: string) {
    chatOf(tabId).store.setState({ draft });
}

export function focusChat(tabId: string) {
    chatOf(tabId).store.setState((s) => ({ focus: s.focus + 1 }));
}

/** Empieza otra conversación. Lo escrito se queda. */
export function clear(tabId: string, flow: FlowStoreApi) {
    const chat = chatOf(tabId);
    if (chat.store.getState().running) return;
    chat.runtime.conversation = undefined;
    chat.runtime.conversationKey = undefined;
    chat.store.setState({ ...EMPTY_CHAT });
    clearMarks(flow);
}

/** Quita o vuelve a poner lo que hizo una vuelta, si el lienzo sigue como lo dejó. */
export function toggleCheckpoint(flow: FlowStoreApi, item: Extract<ChatItem, { kind: 'checkpoint' }>) {
    const current = snapshotOf(flow.getState());
    if (current === item.after) flow.getState().undo();
    else if (current === item.before) flow.getState().redo();
}

/** La conversación del modelo. Cambiar de proveedor o de modelo empieza otra. */
function conversationFor(chat: Chat, config: AiConfig, model: string, specs: NodeSpec[]): Conversation {
    const key = [config.provider, model, config.provider === 'local' ? config.localUrl : ''].join('|');
    const { runtime } = chat;
    if (runtime.conversation && runtime.conversationKey === key) return runtime.conversation;
    if (runtime.conversation) {
        const notice = noticeItem('info', 'Cambiaste de modelo: el nuevo no ve lo que se habló antes.');
        chat.store.setState((s) => ({ items: [...s.items, notice] }));
    }
    runtime.conversation = createConversation(config, {
        model,
        system: systemPrompt(specs),
        tools: toolSpecs(FLOW_TOOLS),
        // Se lee en cada petición: cambiarlo no empieza otra conversación.
        effort: () => {
            const ai = useUserStore.getState().ai;
            return chosenEffort(
                ai,
                modelsOf(ai).find((m) => m.id === model)
            );
        },
    });
    runtime.conversationKey = key;
    return runtime.conversation;
}

function approve(chat: Chat, { id, approval }: PermissionRequest): Promise<boolean> {
    const { confirmRuns, confirmEdits } = useUserStore.getState().ai;
    const asks = approval === 'run' ? confirmRuns : confirmEdits;
    if (!asks || chat.store.getState().allowed.includes(approval)) return Promise.resolve(true);

    chat.store.setState((s) => ({ items: patchTool(s.items, id, { state: 'approval', approval }) }));
    return new Promise((resolve) => {
        chat.runtime.pending = {
            approval,
            resolve: (allowed) => {
                chat.runtime.pending = undefined;
                chat.store.setState((s) => ({
                    items: patchTool(s.items, id, { state: 'running', approval: undefined }),
                }));
                resolve(allowed);
            },
        };
    });
}

function show(chat: Chat, event: AgentEvent) {
    if (event.type === 'usage') chat.store.setState({ usage: event.usage });
    else chat.store.setState((s) => ({ items: applyEvent(s.items, event) }));
}

/** Los títulos de las herramientas que cambiaron el lienzo, para resumir la vuelta. */
function changeLog(flow: FlowStoreApi, before: string) {
    const titles = new Map<string, string>();
    const list: string[] = [];
    let last = before;
    return {
        list,
        see(event: AgentEvent) {
            if (event.type === 'tool-call') titles.set(event.id, event.title);
            if (event.type !== 'tool-done' || !event.ok) return;
            const now = snapshotOf(flow.getState());
            if (now !== last) list.push(titles.get(event.id) ?? '');
            last = now;
        },
    };
}

/** El estado de los nodos mencionados va con el mensaje, para que no tenga que buscarlos. */
function withMentions(text: string, nodes: AppNode[], specs: NodeSpec[]): string {
    if (!nodes.length) return text;
    const views = nodes.map((node) =>
        nodeView(
            node,
            specs.find((s) => s.type === node.type)
        )
    );
    return `${text}\n\n<mentioned_nodes>\n${JSON.stringify(views, null, 2)}\n</mentioned_nodes>`;
}

/** Las marcas «Nuevo» y «Cambiado» enseñan lo de la última vuelta. */
function clearMarks(flow: FlowStoreApi) {
    const { nodes } = flow.getState();
    if (!nodes.some((n) => n.data.ai)) return;
    flow.setState({ nodes: nodes.map((n) => (n.data.ai ? { ...n, data: { ...n.data, ai: undefined } } : n)) });
}
