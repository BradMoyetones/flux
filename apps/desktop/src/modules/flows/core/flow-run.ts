import { toast } from 'sonner';
import { api } from '@flux/api';

import { errorMessage } from '@/shared/utils/error-message';
import { buildWorkflow, type AppNode, type AppNodeData } from './flow-document';
import type { FlowState, GetFlow, SetFlow } from './flow-state';
import { reaches } from './connections';
import { givenBy, inputValue } from './inputs';

/** Los nodos tal como están antes de ejecutarse. Los que no cuelgan de `from` no van a correr. */
export function beforeRun({ nodes, edges }: Pick<FlowState, 'nodes' | 'edges'>, from?: string): AppNode[] {
    return nodes.map((n) => ({
        ...n,
        data: {
            ...n.data,
            status: !from || reaches(edges, from, n.id) ? 'pending' : undefined,
            ms: undefined,
            progress: undefined,
            input: undefined,
            output: undefined,
            error: undefined,
        },
    }));
}

type RunActions = Pick<
    FlowState,
    | 'updateNodeStatus'
    | 'testNode'
    | 'executeWorkflow'
    | 'stopWorkflow'
    | 'setActive'
    | 'loadRuns'
    | 'hydrateExecutionState'
>;

/** Ejecutar, probar un nodo, activar o pausar, y lo que se sabe de las ejecuciones. */
export function runActions(set: SetFlow, get: GetFlow): RunActions {
    return {
        updateNodeStatus: ({ node_id, status, input, output, error }) => {
            const now = Date.now();
            set({
                nodes: get().nodes.map((node) => {
                    if (node.id !== node_id) return node;
                    const { data } = node;
                    // Un reintento vuelve a avisar de que empieza: cuenta desde el primero.
                    const startedAt = status === 'running' && data.status !== 'running' ? now : data.startedAt;
                    // Un nodo que se repite termina dos veces: en su última vuelta y, sin volver a empezar, en conjunto.
                    const ended = status === 'success' || status === 'error';
                    const ms = !ended ? undefined : data.status === 'running' ? now - (startedAt ?? now) : data.ms;
                    // Lo que recibió llega al empezar, y lo que devolvió, al terminar.
                    return {
                        ...node,
                        data: { ...data, status, startedAt, ms, input: input ?? data.input, output, error },
                    };
                }),
            });
        },

        testNode: async (nodeId) => {
            const mark = (data: Partial<AppNodeData>) =>
                set({ nodes: get().nodes.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, ...data } } : n)) });
            set({ tested: true });
            mark({
                testing: true,
                status: 'running',
                startedAt: Date.now(),
                ms: undefined,
                progress: undefined,
                input: undefined,
                output: undefined,
                error: undefined,
            });
            try {
                // Con los datos de la última ejecución; si no hubo, con los del primer horario que dé alguno.
                const { answers, nodes, givenFor } = get();
                const given = givenFor(answers ? answers.from : nodes.find((n) => n.data.settings?.inputs)?.id);
                await api.execution.testNode(buildWorkflow(get(), get().workflowPath), nodeId, given);
            } catch (err) {
                mark({ status: undefined });
                toast.error('No se pudo probar el nodo', { description: errorMessage(err) });
                return errorMessage(err);
            } finally {
                mark({ testing: false });
            }
        },

        executeWorkflow: async (from, values = {}) => {
            const state = get();
            if (!state.workflowId || state.isExecuting) return;

            const payload = buildWorkflow(state, state.workflowPath);
            const proposed = givenBy(state.nodes.find((n) => n.id === from));
            const changed = state.inputs.filter((i) => i.key in values && values[i.key] !== inputValue(i, proposed));
            const given = Object.fromEntries(changed.map((i) => [i.key, values[i.key]]));
            set({ isExecuting: true, tested: false, answers: { from, given }, nodes: beforeRun(state, from) });
            try {
                await api.execution.executeWorkflow(payload, from, get().givenFor(from));
            } catch (err) {
                set({
                    isExecuting: false,
                    nodes: get().nodes.map((n) => ({ ...n, data: { ...n.data, status: undefined } })),
                });
                toast.error('No se pudo ejecutar el flujo', { description: errorMessage(err) });
                return errorMessage(err);
            }
        },

        stopWorkflow: async () => {
            const { workflowId, isExecuting } = get();
            if (!isExecuting) return;
            try {
                // El backend emite workflow://status (cancelled) y los nodos pendientes pasan a 'cancelled'.
                await api.execution.stopWorkflow(workflowId);
            } catch (err) {
                toast.error('No se pudo detener el flujo', { description: errorMessage(err) });
            }
        },

        setActive: async (active) => {
            const state = get();
            let done = true;
            try {
                if (active) await api.scheduler.scheduleWorkflow(buildWorkflow(state, state.workflowPath));
                else await api.scheduler.unscheduleWorkflow(state.workflowId);
            } catch (err) {
                done = false;
                toast.error(active ? 'No se pudo activar el flujo' : 'No se pudo pausar el flujo', {
                    description: errorMessage(err),
                });
            }
            await get().hydrateExecutionState();
            return done;
        },

        loadRuns: async () => {
            try {
                set({ runs: await api.runs.list(get().workflowId) });
            } catch (err) {
                toast.error('No se pudo leer el historial', { description: errorMessage(err) });
            }
        },

        hydrateExecutionState: async () => {
            const state = get();
            if (!state.workflowId) return;

            try {
                const { executing, scheduled } = await api.execution.getActiveWorkflows();
                set({
                    isExecuting: executing.includes(state.workflowId),
                    schedule: scheduled.find((s) => s.workflowId === state.workflowId) ?? null,
                });
            } catch (err) {
                console.error('Failed to hydrate execution state', err);
            }
        },
    };
}
