import { api, type AiConfig, type AiMode, type NodeSpec } from '@flux/api';
import { arrangeNodes } from '@/modules/flows/core/layout';
import { regroup } from '@/modules/flows/core/notes';
import { snapshotOf, type AppNode } from '@/modules/flows/core/flow-document';
import type { FlowState, FlowStoreApi } from '@/modules/flows/core/use-flow-store';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import type { AgentEvent, PermissionRequest } from '../core/agent';
import { createConversation, type Conversation } from '../core/conversation';
import type { FailureKind } from '../core/model/errors';
import { asksFor, grantOf } from '../core/permissions';
import { systemPrompt } from '../core/prompt';
import { alternativeModel, chosenEffort, chosenModel, effortLevels, providerInfo } from '../core/providers';
import { askTitle, fallbackTitle } from '../core/title';
import { FLOW_TOOLS, toolSpecs, type ToolContext } from '../core/tools';
import { nodeView } from '../core/tools/shared';
import {
    applyEvent,
    checkpointItem,
    endTurn,
    failureItem,
    handoff,
    noticeItem,
    patchTool,
    userItem,
    type ChatItem,
} from '../core/transcript';
import { chatOf, EMPTY_CHAT, type Chat, type Memory } from './chat-store';
import { modelsOf } from './models-store';

/** Lo que el chat necesita del editor de su pestaña. */
export interface ChatEnv {
    flow: FlowStoreApi;
    specs: NodeSpec[];
    reveal: ToolContext['reveal'];
    show: ToolContext['show'];
    appearance: ToolContext['appearance'];
}

/** Lo que se escribe al preguntar por un nodo que falló. Nunca se envía solo. */
export const ERROR_PROMPT = '¿Por qué falla este nodo y cómo lo arreglo?';

/** Manda lo escrito o, si se da, `say`: entonces lo escrito se queda. */
export async function send(tabId: string, env: ChatEnv, say?: string): Promise<void> {
    const chat = chatOf(tabId);
    const { draft, mentions, running } = chat.store.getState();
    const text = (say ?? draft).trim();
    const config = useUserStore.getState().ai;
    const model = chosenModel(config);
    if (running || !text || !model) return;

    const { flow, specs } = env;
    const { conversation, recap } = conversationFor(chat, config, model, specs);
    const nodes = mentions.flatMap((id) => flow.getState().nodes.find((n) => n.id === id) ?? []);
    chat.store.setState((s) => ({
        draft: say ? s.draft : '',
        mentions: [],
        items: [
            ...s.items,
            userItem(
                text,
                nodes.map((n) => n.data.name)
            ),
        ],
    }));

    const { workflowId } = flow.getState();
    const first = !chat.store.getState().chatId;
    if (first) chat.store.setState({ chatId: crypto.randomUUID(), title: fallbackTitle(text) });
    // Solo con Claude a la vez: los locales atienden de una en una y los gratis cuentan cada petición.
    const titleNow = first && (config.provider === 'anthropic' || config.provider === 'claudeCode');
    if (titleNow) nameChat(chat, config, model, text, workflowId);
    const answered = await converse(
        chat,
        env,
        conversation,
        model,
        recap + withContext(text, flow.getState().workflowName, nodes, specs)
    );
    if (first && !titleNow && answered) nameChat(chat, config, model, text, workflowId);
}

/** Vuelve a pedir la respuesta que falló, sin repetir lo ya hecho. Con `model`, sigue con ese. */
export async function retry(tabId: string, env: ChatEnv, model?: string): Promise<void> {
    const chat = chatOf(tabId);
    if (chat.store.getState().running) return;
    const { updateAiConfig } = useUserStore.getState();
    const before = useUserStore.getState().ai;
    if (model) await updateAiConfig({ models: { ...before.models, [before.provider]: model } });
    const config = useUserStore.getState().ai;
    const chosen = chosenModel(config);
    if (!chosen) return;

    chat.store.setState((s) => ({ items: s.items.filter((item) => item.kind !== 'failure') }));
    const { conversation, recap } = conversationFor(chat, config, chosen, env.specs);
    const last = chat.store
        .getState()
        .items.filter((item) => item.kind === 'user')
        .at(-1);
    // Claude Code no guarda un mensaje que no llegó a contestar.
    const again = config.provider === 'claudeCode' ? last?.text : undefined;
    await converse(chat, env, conversation, chosen, recap ? `${recap}Finish the person's last message.` : again);
}

/** Deja de esperar al modelo y le pide lo mismo a otro. */
export async function switchModel(tabId: string, env: ChatEnv, model: string): Promise<void> {
    const { store } = chatOf(tabId);
    const stopped = new Promise<void>((resolve) => {
        const off = store.subscribe((s) => {
            if (s.running) return;
            off();
            resolve();
        });
    });
    stop(tabId);
    await stopped;
    await retry(tabId, env, model);
}

/** Con qué seguir si el modelo elegido no puede. */
export function alternative(tabId: string, reason?: FailureKind) {
    if (reason === 'key' || reason === 'long') return undefined;
    const config = useUserStore.getState().ai;
    return alternativeModel(config, modelsOf(config), chatOf(tabId).runtime.failed ?? [], reason === 'paid');
}

/**
 * Una vuelta con el modelo. Todo lo que cambie en el lienzo se deshace de una vez. Devuelve si
 * llegó a contestar.
 */
async function converse(
    chat: Chat,
    { flow, specs, reveal, show: showPlace, appearance }: ChatEnv,
    conversation: Conversation,
    model: string,
    prompt: string | undefined
): Promise<boolean> {
    chat.store.setState({ running: true });
    const controller = new AbortController();
    chat.runtime.controller = controller;
    // Los flujos en los que trabaja en esta vuelta: el de la pestaña y los que abra. Cada uno se deshace aparte.
    const works: { flow: FlowStoreApi; before: string; endStep: () => void }[] = [];
    const work = (target: FlowStoreApi) => {
        ctx.flow = target;
        if (works.some((w) => w.flow === target)) return;
        clearMarks(target);
        const endStep = target.getState().beginStep();
        works.push({ flow: target, before: snapshotOf(target.getState()), endStep });
    };
    const ctx: ToolContext = {
        flow,
        home: flow,
        work,
        isBusy: (path) => works.some((w) => w.flow.getState().workflowPath === path),
        specs,
        placed: new Set(),
        // Lo de otro flujo no se ve en esta pestaña.
        reveal: (id, tab) => ctx.flow === flow && reveal(id, tab),
        show: (place) => (place.what === 'settings' || ctx.flow === flow) && showPlace(place),
        appearance,
        variables: api.config.listVariables,
        workflows: api.workflows.choices,
        signal: controller.signal,
    };
    work(flow);
    const [{ before }] = works;
    const changes = changeLog(flow, before);
    let failure: ChatItem | undefined;
    try {
        await conversation.turn(prompt, {
            tools: FLOW_TOOLS,
            ctx,
            approve: (request) => approve(chat, request),
            emit: (event) => {
                changes.see(event);
                show(chat, event);
            },
            signal: controller.signal,
        });
        chat.runtime.failed = undefined;
    } catch (error) {
        if (!controller.signal.aborted) {
            failure = failureItem(error);
            chat.runtime.failed = [...(chat.runtime.failed ?? []), model];
        }
    } finally {
        // Lo que añadió en esta vuelta se ordena ya con todas sus conexiones, en el mismo paso de deshacer.
        for (const { flow, endStep } of works) {
            const { nodes, notes, setNotes } = flow.getState();
            const loose = nodes.filter((n) => n.data.ai === 'new' && !ctx.placed.has(n.id));
            arrangeNodes(
                flow,
                loose.map((n) => n.id),
                specs
            );
            if (loose.length && notes.length) setNotes(regroup(notes, nodes, flow.getState().nodes));
            endStep();
        }
        const others = works
            .slice(1)
            .filter((w) => snapshotOf(w.flow.getState()) !== w.before)
            .map((w) => `«${w.flow.getState().workflowName}»`);
        chat.runtime.controller = undefined;
        const after = snapshotOf(flow.getState());
        chat.store.setState((s) => ({
            running: false,
            waiting: undefined,
            items: [
                ...endTurn(s.items),
                ...(controller.signal.aborted ? [noticeItem('info', 'Detenido.')] : []),
                ...(after !== before ? [checkpointItem(before, after, changes.list)] : []),
                ...(others.length
                    ? [noticeItem('info', `También cambió ${others.join(', ')}. Se deshace en su propia pestaña.`)]
                    : []),
                // Lo último: lleva los botones para seguir.
                ...(failure ? [failure] : []),
            ],
        }));
        persist(chat, flow.getState().workflowId);
    }
    return !failure && !controller.signal.aborted;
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
    if (choice === 'always') chat.store.setState((s) => ({ allowed: [...s.allowed, grantOf(pending.request)] }));
    pending.resolve(choice !== 'deny');
}

/** Cambia cuánto permiso pide el asistente. Lo que estaba preguntando sigue solo si ya no hace falta. */
export function setMode(tabId: string, mode: AiMode) {
    void useUserStore.getState().updateAiConfig({ mode });
    const { pending } = chatOf(tabId).runtime;
    if (pending && !asksFor(mode, pending.request.approval.kind)) pending.resolve(true);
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

/** Empieza otra conversación. La anterior ya quedó guardada; lo escrito se queda. */
export function clear(tabId: string, flow: FlowStoreApi) {
    const chat = chatOf(tabId);
    if (chat.store.getState().running) return;
    reset(chat);
    clearMarks(flow);
}

/** Al abrir el chat de un flujo vuelve su última conversación, una vez por pestaña y flujo. */
export async function restoreLatest(tabId: string, workflowId: string, flow: FlowStoreApi) {
    const chat = chatOf(tabId);
    if (chat.runtime.restoredFor === workflowId) return;
    chat.runtime.restoredFor = workflowId;
    if (chat.store.getState().chatId) return;
    const [latest] = await api.ai.chats.list(workflowId, 1).catch(() => []);
    // Si mientras tanto ya empezó otra, esa se queda.
    if (latest && !chat.store.getState().chatId) await openChat(tabId, latest.id, flow);
}

/** Abre una conversación guardada, con lo que recordaba el modelo para seguirla. */
export async function openChat(tabId: string, id: string, flow: FlowStoreApi) {
    const chat = chatOf(tabId);
    const saved = await api.ai.chats.get(id).catch(() => null);
    // Mientras se leía pudo empezar a escribir y enviar: lo de ahora manda.
    if (!saved || chat.store.getState().running) return;
    reset(chat);
    chat.runtime.memory = (saved.memory as Memory | null) ?? undefined;
    chat.store.setState({ chatId: saved.id, title: saved.title, items: saved.items as ChatItem[] });
    clearMarks(flow);
}

export async function deleteChat(tabId: string, id: string, flow: FlowStoreApi) {
    await api.ai.chats.remove(id);
    if (chatOf(tabId).store.getState().chatId === id) clear(tabId, flow);
}

function reset(chat: Chat) {
    chat.runtime.titling?.abort();
    chat.runtime.conversation = undefined;
    chat.runtime.conversationKey = undefined;
    chat.runtime.memory = undefined;
    chat.runtime.failed = undefined;
    chat.store.setState({ ...EMPTY_CHAT });
}

/** Guarda la conversación y lo que recuerda el modelo. Si falla, el chat sigue igual. */
function persist(chat: Chat, workflowId: string) {
    const { chatId, title, items } = chat.store.getState();
    if (!chatId) return;
    const { conversation, conversationKey, memory } = chat.runtime;
    api.ai.chats
        .save({
            id: chatId,
            workflowId,
            title: title ?? '',
            // Las huellas del lienzo pesan y, al reabrir, ya no hay con qué deshacer.
            items: items.map((item) =>
                item.kind === 'checkpoint' ? { ...item, before: undefined, after: undefined } : item
            ),
            memory:
                conversation && conversationKey
                    ? { key: conversationKey, history: conversation.history() }
                    : (memory ?? null),
        })
        .catch((error) => console.warn('No se pudo guardar la conversación:', errorMessage(error)));
}

/** Pide el título al mismo modelo, pensando lo mínimo. Si falla, se queda el primer mensaje recortado. */
function nameChat(chat: Chat, config: AiConfig, model: string, text: string, workflowId: string) {
    const { chatId } = chat.store.getState();
    const controller = new AbortController();
    chat.runtime.titling = controller;
    const effort = effortLevels(
        config.provider,
        modelsOf(config).find((m) => m.id === model)
    )[0];
    askTitle(config, model, text, effort, controller.signal)
        .then((title) => {
            if (chat.store.getState().chatId !== chatId) return;
            chat.store.setState({ title });
            // Si la respuesta ya terminó, ya se guardó sin él.
            if (!chat.store.getState().running) persist(chat, workflowId);
        })
        .catch((error) => {
            if (!controller.signal.aborted) console.warn('El modelo no dio título:', errorMessage(error));
        })
        .finally(() => {
            if (chat.runtime.titling === controller) chat.runtime.titling = undefined;
        });
}

type Checkpoint = Extract<ChatItem, { kind: 'checkpoint' }>;

/** Qué se puede hacer con lo que cambió una vuelta: quitarlo o, si ya se quitó, volver a ponerlo. */
export function checkpointMove(state: FlowState, { before, after }: Checkpoint): 'undo' | 'redo' | undefined {
    if (!before || !after) return undefined;
    const current = snapshotOf(state);
    if (current === after && state.past.includes(before)) return 'undo';
    if (current === before && state.future.includes(after)) return 'redo';
    return undefined;
}

/** Quita o vuelve a poner lo que hizo una vuelta, si el lienzo sigue como lo dejó. */
export function toggleCheckpoint(flow: FlowStoreApi, item: Checkpoint) {
    const move = checkpointMove(flow.getState(), item);
    if (!move) return;
    // Casi siempre es un paso; son más si el asistente también deshizo o descartó.
    const target = move === 'undo' ? item.before : item.after;
    do flow.getState()[move]();
    while (snapshotOf(flow.getState()) !== target);
}

/** La conversación del modelo. Cambiar de proveedor o de modelo empieza otra, que recibe en `recap` lo hablado. */
function conversationFor(
    chat: Chat,
    config: AiConfig,
    model: string,
    specs: NodeSpec[]
): { conversation: Conversation; recap: string } {
    const key = [config.provider, model, config.provider === 'local' ? config.localUrl : ''].join('|');
    const { runtime } = chat;
    if (runtime.conversation && runtime.conversationKey === key)
        return { conversation: runtime.conversation, recap: '' };
    // Una conversación reabierta sigue donde estaba si es con el mismo proveedor y modelo.
    const { memory } = runtime;
    runtime.memory = undefined;
    const recap = memory?.key === key ? '' : handoff(chat.store.getState().items);
    if (recap) {
        const notice = noticeItem('info', `Sigue ${labelOf(config, model)}, con un resumen de lo hablado.`);
        chat.store.setState((s) => ({ items: [...s.items, notice] }));
    }
    const info = () => modelsOf(config).find((m) => m.id === model);
    runtime.conversation = createConversation(config, {
        model,
        history: memory?.key === key ? memory.history : undefined,
        system: systemPrompt(specs),
        tools: toolSpecs(FLOW_TOOLS),
        // Se lee en cada petición: cambiarlo no empieza otra conversación.
        effort: () => chosenEffort(useUserStore.getState().ai, info()),
        fallback: () => !!info()?.fallback,
    });
    runtime.conversationKey = key;
    return { conversation: runtime.conversation, recap: recap && `${recap}\n\n` };
}

const labelOf = (config: AiConfig, model: string) =>
    [...providerInfo(config.provider).suggested, ...modelsOf(config)].find((m) => m.id === model)?.label ?? model;

function approve(chat: Chat, request: PermissionRequest): Promise<boolean> {
    const { id, approval } = request;
    const { mode } = useUserStore.getState().ai;
    if (!asksFor(mode, approval.kind) || chat.store.getState().allowed.includes(grantOf(request)))
        return Promise.resolve(true);

    chat.store.setState((s) => ({ items: patchTool(s.items, id, { state: 'approval', approval }) }));
    return new Promise((resolve) => {
        chat.runtime.pending = {
            request,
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
    if (event.type === 'usage') return chat.store.setState({ usage: event.usage });
    const waiting = event.type === 'retry' ? event : undefined;
    chat.store.setState((s) => ({ items: applyEvent(s.items, event), waiting }));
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

/** Con el mensaje van el flujo en el que está, que en la vuelta anterior pudo ser otro, y el estado de los nodos mencionados. */
function withContext(text: string, flowName: string, nodes: AppNode[], specs: NodeSpec[]): string {
    const where = `${text}\n\n<open_flow>${flowName}</open_flow>`;
    if (!nodes.length) return where;
    const views = nodes.map((node) =>
        nodeView(
            node,
            specs.find((s) => s.type === node.type)
        )
    );
    return `${where}\n<mentioned_nodes>\n${JSON.stringify(views, null, 2)}\n</mentioned_nodes>`;
}

/** Las marcas «Nuevo» y «Cambiado» enseñan lo de la última vuelta. */
function clearMarks(flow: FlowStoreApi) {
    const { nodes } = flow.getState();
    if (!nodes.some((n) => n.data.ai)) return;
    flow.setState({ nodes: nodes.map((n) => (n.data.ai ? { ...n, data: { ...n.data, ai: undefined } } : n)) });
}
