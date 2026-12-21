import { useMemo } from 'react';
import { getDefaultStore, useAtomValue, useSetAtom } from 'jotai';
import type { Viewport } from '@xyflow/react';
import { toast } from 'sonner';
import type { Given, NodeSpec } from '@flux/api';
import { focusChat, mention } from '@/modules/ai/stores/chat-actions';
import { isLost, wordsFor } from '@/modules/connections/connector';
import { useHomeStore } from '@/modules/home/stores/home-store';
import { flowTabPath } from '@/shared/router/route-meta';
import { useTabId } from '@/shared/state/tab-context';
import { tabScopedAtom } from '@/shared/state/tab-scoped';
import { tabActions } from '@/shared/state/tabs';
import { errorMessage } from '@/shared/utils/error-message';
import { sidesOf, splitEdge } from '../core/connections';
import type { AppNode, AppNodeData } from '../core/flow-document';
import { makeRoom } from '../core/layout';
import { mixedLoop } from '../core/loops';
import { groupsOf, regroup } from '../core/notes';
import { configureNode, nodeOutputs, outputsOf } from '../core/outputs';
import { tidyEdges, tidyNodes, type Direction } from '../core/tidy';
import { leadWith, startOf } from '../core/triggers';
import { useFlowStoreApi } from '../core/use-flow-store';
import { accountOf, defaultConfig, missingFields, newConfig, useNodeSpecs } from '../plugins/specs';
import { toLink } from './use-connections';

export type NodeTab = 'config' | 'result';

/** Cómo está colocado el editor de una pestaña. Sobrevive al cambiar de pestaña. */
interface EditorLayout {
    left: boolean;
    /** Sin decidir hasta saber si el flujo tiene nodos. */
    bottom?: boolean;
    /** Hay algo abierto a la derecha y la ventana es baja: el panel de abajo se pliega hasta que se cierre. */
    crowded?: boolean;
    folded?: boolean;
    right: { kind: 'node'; id: string; tab: NodeTab } | { kind: 'flow' } | null;
    /** La columna del asistente de IA. */
    chat: boolean;
    /** La ejecución elegida en el historial; `null`: la de ahora o la última. */
    run: string | null;
    /** El nodo elegido en esa ejecución; sin él, el que falló o el último que corrió. */
    node?: string;
    viewport?: Viewport;
    /** El buscador de nodos del lienzo está abierto. */
    searching?: boolean;
    /** Se están pidiendo los datos de entrada para ejecutar desde ese disparador. */
    asking?: { from?: string };
    /** El nodo cuyos obligatorios vacíos se marcan, y el campo del que se quejó su última prueba. */
    invalid?: { node: string; field?: string };
}

const layoutScope = tabScopedAtom<EditorLayout>({ left: true, right: null, chat: false, run: null });

export const useEditorLayout = () => useAtomValue(layoutScope.family(useTabId()));

/**
 * Abre el flujo (o vuelve a su pestaña) en esa ejecución. Con `nodeId`, el nodo que la detuvo
 * queda elegido y con sus ajustes a la vista.
 */
export function openRun({ path, runId, nodeId }: { path: string; runId: string; nodeId: string | null }) {
    const tabId = tabActions.open(flowTabPath(path));
    if (!tabId) return;
    getDefaultStore().set(layoutScope.family(tabId), (layout) => ({
        ...layout,
        bottom: true,
        run: runId,
        node: nodeId ?? undefined,
        right: nodeId ? { kind: 'node', id: nodeId, tab: 'config' } : layout.right,
    }));
}

/** Un nodo por crear: de qué punto de qué nodo sale y dónde queda. */
export interface NextNode {
    source: string;
    sourceHandle: string | null;
    position: { x: number; y: number };
}

/** Lo que se puede hacer en el editor, desde sus botones, sus menús y el teclado. */
export function useEditor() {
    const tabId = useTabId();
    const flow = useFlowStoreApi();
    const setLayout = useSetAtom(layoutScope.family(tabId));
    const specs = useNodeSpecs();

    return useMemo(() => {
        // Pedir el panel de abajo lo abre aunque estuviera plegado.
        const arrange = (patch: Partial<EditorLayout>) =>
            setLayout((layout) => ({ ...layout, ...(patch.bottom && { folded: false }), ...patch }));
        const openNode = (id: string, tab: NodeTab = 'config') => arrange({ right: { kind: 'node', id, tab } });
        const create = (spec: NodeSpec, position?: { x: number; y: number }) =>
            flow
                .getState()
                .addNode({
                    type: spec.type,
                    label: spec.label,
                    config: newConfig(spec),
                    version: spec.version,
                    position,
                });

        const run = (from?: string, values?: Given) => {
            arrange({ run: null, bottom: true, asking: undefined });
            flow.getState().executeWorkflow(from, values);
        };

        return {
            arrange,
            openNode,
            run,
            toggleChat: () => {
                setLayout((layout) => ({ ...layout, chat: !layout.chat }));
                focusChat(tabId);
            },
            /** Abre el asistente con ese nodo como contexto, listo para escribir. No envía nada. */
            askAi: (id?: string) => {
                arrange({ chat: true });
                const node = id && flow.getState().nodes.find((n) => n.id === id);
                if (node) mention(tabId, node);
                else focusChat(tabId);
            },
            toggleBottom: () =>
                setLayout((layout) => ({ ...layout, bottom: !layout.bottom || layout.folded, folded: false })),
            /** Pliega o despliega el panel de abajo solo cuando eso cambia: mientras tanto manda el usuario. */
            crowd: (crowded: boolean) =>
                setLayout((layout) =>
                    !!layout.crowded === crowded ? layout : { ...layout, crowded, folded: crowded }
                ),
            /** `visible`: si se ve ahora. En una ventana estrecha puede estar abierto y no caber. */
            toggleLeft: (visible: boolean) =>
                setLayout((layout) => ({
                    ...layout,
                    left: !visible,
                    right: !visible && layout.left ? null : layout.right,
                })),

            save: async () => {
                const { workflowPath, saveWorkflow } = flow.getState();
                try {
                    const path = await saveWorkflow();
                    if (path && path !== workflowPath) tabActions.updatePath(tabId, flowTabPath(path));
                } catch (error) {
                    toast.error('No se pudo guardar el flujo', { description: errorMessage(error) });
                }
                useHomeStore.getState().load();
            },
            /** Desde ese disparador o, sin decir cuál, desde el que toque (`startOf`). Si el flujo pide datos, los pregunta. */
            execute: (from?: string) => {
                const { nodes, inputs, isExecuting } = flow.getState();
                if (!nodes.length || isExecuting) return;
                const start = from ?? startOf(nodes, specs)?.id;
                if (inputs.length) arrange({ asking: { from: start } });
                else run(start);
            },
            test: (id: string) => {
                // Antes de ejecutar, lo que fallaría seguro: el campo se marca y se rellena ahí mismo.
                const node = flow.getState().nodes.find((n) => n.id === id);
                const spec = specs.find((s) => s.type === node?.type);
                const missing = node && spec ? missingFields(spec.fields, node.data.config) : [];
                if (missing.length) {
                    arrange({ right: { kind: 'node', id, tab: 'config' }, invalid: { node: id } });
                    const names = missing.map((f) => `«${f.label}»`).join(', ');
                    toast.error(missing.length === 1 ? `Falta completar ${names}` : `Faltan ${names}`, {
                        id: `missing:${id}`,
                        description: 'Rellénalo para probar el nodo.',
                    });
                    return;
                }
                const used = node && accountOf(spec, node.data.config);
                if (used && isLost(used.connector, used.connector.accounts(), used.account)) {
                    const words = wordsFor(used.connector.noun);
                    openNode(id);
                    toast.error(words.lost, { id: `missing:${id}`, description: words.missing });
                    return;
                }
                arrange({ run: null, right: { kind: 'node', id, tab: 'result' }, invalid: undefined });
                flow.getState().testNode(id);
            },
            add: (spec: NodeSpec, position?: { x: number; y: number }) => {
                const endStep = flow.getState().beginStep();
                const id = create(spec, position);
                if (spec.trigger) leadWith(flow, specs, id, !position);
                endStep();
                openNode(id);
            },
            /** Crea el nodo que sigue a ese punto de otro, ya unido a él. */
            append: ({ source, sourceHandle, position }: NextNode, spec: NodeSpec) => {
                const { onConnect, beginStep } = flow.getState();
                const endStep = beginStep();
                const id = create(spec, position);
                onConnect(toLink({ source, sourceHandle, target: id, targetHandle: null }, flow));
                endStep();
                openNode(id);
            },
            /** Coloca todo el flujo. Los lados elegidos a mano eran para como estaba antes. */
            tidy: (direction: Direction) => {
                const { nodes, edges, notes, setNodes, setEdges, setNotes, beginStep } = flow.getState();
                const endStep = beginStep();
                const outputs = (node: AppNode) => nodeOutputs(specs, node);
                const placed = tidyNodes(nodes, edges, direction, outputs, groupsOf(notes, nodes));
                setNodes(placed);
                setNotes(regroup(notes, nodes, placed));
                setEdges(tidyEdges(edges, placed, direction));
                endStep();
            },
            /** Pone un nodo en medio de esa conexión. Si no cabe, aparta lo que sigue. */
            insert: (edgeId: string, spec: NodeSpec) => {
                const { nodes, edges, notes, setNodes, setEdges, setNotes, beginStep } = flow.getState();
                const edge = edges.find((e) => e.id === edgeId);
                const [from, to] = [edge?.source, edge?.target].map((id) => nodes.find((n) => n.id === id));
                if (!edge || !from || !to) return;
                const endStep = beginStep();
                const room = makeRoom(nodes, from, to, sidesOf(edge, from, to).to);
                setNodes(room.nodes);
                setNotes(regroup(notes, nodes, room.nodes));
                const id = create(spec, room.position);
                const split = outputsOf(spec, { config: defaultConfig(spec) }).map((o) =>
                    splitEdge(edges, edgeId, id, o.id)
                );
                // Por la primera salida, salvo que lo que sigue quede a medias dentro de una repetición.
                const all = flow.getState().nodes;
                setEdges(split.find((next) => !mixedLoop(next, all, specs)) ?? split[0]);
                endStep();
                openNode(id);
            },
            configure: (id: string, data: Partial<AppNodeData>) => configureNode(flow, specs, id, data),
            /** Sin `id`, el nodo seleccionado. */
            duplicate: (id = flow.getState().nodes.find((node) => node.selected)?.id) => {
                const copy = id && flow.getState().duplicateNode(id);
                if (copy) openNode(copy);
            },
        };
    }, [tabId, flow, setLayout, specs]);
}
