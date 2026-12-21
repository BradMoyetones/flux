import { toast } from 'sonner';
import {
    api,
    type NodeExecutionEvent,
    type NodeProgressEvent,
    type NodeStatus,
    type SchedulerStatus,
    type WorkflowExecutionEvent,
    type WorkflowMetadata,
} from '@flux/api';

import { beforeRun } from './flow-run';
import type { FlowStoreApi } from './flow-state';
import { openFlowStores } from './flow-store';

/** Aplica `fn` a todos los stores que tienen cargado ese workflow (aunque su tab esté en segundo plano). */
function forEachStoreOf(workflowId: string, fn: (store: FlowStoreApi) => void) {
    for (const store of openFlowStores()) {
        if (store.getState().workflowId === workflowId) fn(store);
    }
}

/** ¿Se ve en el lienzo lo que pasa en esa ejecución? Sin id, es la prueba de un nodo suelto. */
function isShown(store: FlowStoreApi, runId: string | null): boolean {
    // Empezó antes de abrir el flujo: se sigue desde aquí.
    if (runId && !store.getState().runId) store.setState({ runId });
    return !runId || store.getState().runId === runId;
}

// Setup global Tauri listeners outside of components to avoid re-renders or multiple bounds
let initializedListeners = false;
export const setupFlowListeners = async () => {
    if (initializedListeners) return;
    initializedListeners = true;

    await api.events.listen<NodeExecutionEvent>('workflow://node-status', (event) => {
        const payload = event.payload;
        const statusStr =
            typeof payload.status === 'string' ? ((payload.status as string).toLowerCase() as NodeStatus) : 'pending';
        forEachStoreOf(payload.workflow_id, (store) => {
            if (isShown(store, payload.run_id)) store.getState().updateNodeStatus({ ...payload, status: statusStr });
        });
    });

    await api.events.listen<NodeProgressEvent>('workflow://node-progress', ({ payload }) => {
        const { workflow_id, run_id, node_id, done, total } = payload;
        forEachStoreOf(workflow_id, (store) => {
            if (!isShown(store, run_id)) return;
            const nodes = store
                .getState()
                .nodes.map((n) => (n.id === node_id ? { ...n, data: { ...n.data, progress: { done, total } } } : n));
            store.setState({ nodes });
        });
    });

    await api.events.listen<WorkflowExecutionEvent>('workflow://status', (event) => {
        const payload = event.payload;
        const statusStr =
            typeof payload.status === 'string' ? ((payload.status as string).toLowerCase() as NodeStatus) : 'pending';

        const terminal = statusStr === 'success' || statusStr === 'error' || statusStr === 'cancelled';
        forEachStoreOf(payload.workflow_id, async (store) => {
            if (statusStr === 'running') {
                const nodes = beforeRun(store.getState(), payload.from ?? undefined);
                store.setState({ isExecuting: true, tested: false, runId: payload.run_id, nodes });
            }
            if (!terminal) return;
            const { runId } = store.getState();
            // Primero el historial: así la ejecución pasa de «En marcha» a guardada sin un hueco en medio.
            await Promise.all([store.getState().loadRuns(), store.getState().hydrateExecutionState()]);
            // Si queda otra en marcha o en cola, o empezó mientras tanto, sigue en marcha.
            if (!payload.others && store.getState().runId === runId)
                store.setState({ isExecuting: false, tested: false });
        });
    });

    await api.events.listen<{ workflow_id: string; status: SchedulerStatus }>(
        'workflow://scheduler-status',
        (event) => {
            const { workflow_id, status } = event.payload;

            forEachStoreOf(workflow_id, (store) => store.getState().hydrateExecutionState());

            if (status === 'expired')
                toast.info('Un horario terminó', { description: 'Llegó su fecha de fin y ya no lanzará el flujo.' });
            if (status === 'completed')
                toast.info('Un horario terminó', {
                    description: 'Alcanzó su máximo de ejecuciones y ya no lanzará el flujo.',
                });
        }
    );

    await api.events.listen<{ path: string; metadata: WorkflowMetadata }>('workflow://metadata-updated', (event) => {
        const { path, metadata } = event.payload;
        for (const store of openFlowStores()) {
            if (store.getState().workflowPath === path) store.setState({ metadata });
        }
    });
};
