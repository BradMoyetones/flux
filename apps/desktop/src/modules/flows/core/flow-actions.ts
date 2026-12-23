import { getDefaultStore } from 'jotai';
import type { NodeSpec } from '@flux/api';
import { useHomeStore } from '@/modules/home/stores/home-store';
import { flowTabPath } from '@/shared/router/route-meta';
import { activeTabIdAtom, tabActions } from '@/shared/state/tabs';
import { getFlowStore, tabOf } from './flow-store';
import type { FlowStoreApi } from './flow-state';
import { groupsOf, regroup } from './notes';
import { nodeOutputs } from './outputs';
import { tidyEdges, tidyNodes, type Direction } from './tidy';

/** Lo que se hace con un flujo abierto tanto desde el editor como desde el asistente. */

/** Lo guarda y, si el archivo cambió de nombre, su pestaña lo sigue. Falla si no se pudo. */
export async function saveFlow(flow: FlowStoreApi): Promise<void> {
    const { workflowPath, saveWorkflow } = flow.getState();
    try {
        const path = await saveWorkflow();
        const tabId = tabOf(flow);
        if (tabId && path && path !== workflowPath) tabActions.updatePath(tabId, flowTabPath(path));
    } finally {
        void useHomeStore.getState().load();
    }
}

/** Lo abre en su pestaña sin salir de la que se está viendo. Falla si no se puede leer. */
export async function openFlowBehind(path: string): Promise<FlowStoreApi> {
    const current = getDefaultStore().get(activeTabIdAtom);
    const tabId = tabActions.open(flowTabPath(path));
    if (!tabId) throw new Error(`No se puede abrir ${path}`);
    tabActions.activate(current);
    const flow = getFlowStore(tabId);
    await flow.getState().loadWorkflow(path);
    const { loadError } = flow.getState();
    if (loadError) throw new Error(loadError);
    return flow;
}

/** Coloca todo el flujo. Los lados elegidos a mano eran para como estaba antes. */
export function tidyFlow(flow: FlowStoreApi, specs: NodeSpec[], direction: Direction) {
    const { nodes, edges, notes, setNodes, setEdges, setNotes, beginStep } = flow.getState();
    const endStep = beginStep();
    const placed = tidyNodes(nodes, edges, direction, (node) => nodeOutputs(specs, node), groupsOf(notes, nodes));
    setNodes(placed);
    setNotes(regroup(notes, nodes, placed));
    setEdges(tidyEdges(edges, placed, direction));
    endStep();
}
