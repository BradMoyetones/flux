import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flowTabPath } from '@/shared/router/route-meta';

const workflow = {
    id: 'wf-1',
    name: 'Ventas',
    description: '',
    trigger: { type: 'manual' },
    nodes: [{ id: 'n1', name: 'n1', type: 'http', label: 'HTTP', config: { url: 'https://a.test' }, position: { x: 10, y: 20 } }],
    edges: [],
    metadata: { total_executions: 0 },
};

const apiMock = vi.hoisted(() => ({
    getWorkflow: vi.fn(),
    saveWorkflow: vi.fn(),
    renameWorkflow: vi.fn(),
}));

const executionMock = vi.hoisted(() => ({ testNode: vi.fn(), executeWorkflow: vi.fn(), getActiveWorkflows: vi.fn() }));
const schedulerMock = vi.hoisted(() => ({ scheduleWorkflow: vi.fn(), unscheduleWorkflow: vi.fn() }));
const runsMock = vi.hoisted(() => ({ list: vi.fn() }));
const listeners = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());

vi.mock('@flux/api', () => ({
    api: {
        workflows: apiMock,
        execution: executionMock,
        scheduler: schedulerMock,
        runs: runsMock,
        events: { listen: vi.fn(async (name: string, fn: () => void) => void listeners.set(name, fn)) },
    },
}));

const FILE = '/ws/ventas.flux';

async function setup() {
    vi.resetModules();
    const tabs = await import('@/shared/state/tabs');
    const flow = await import('./use-flow-store');
    const tabId = tabs.tabActions.open(flowTabPath(FILE))!;
    return { tabs, flow, tabId, store: flow.getFlowStore(tabId) };
}

beforeEach(() => {
    localStorage.clear();
    apiMock.getWorkflow.mockReset().mockImplementation(async () => structuredClone(workflow));
    apiMock.saveWorkflow.mockReset().mockResolvedValue(undefined);
    apiMock.renameWorkflow.mockReset();
    executionMock.getActiveWorkflows.mockReset().mockResolvedValue({ executing: [], scheduled: [] });
    schedulerMock.scheduleWorkflow.mockReset();
    schedulerMock.unscheduleWorkflow.mockReset();
    runsMock.list.mockReset().mockResolvedValue([]);
    vi.useRealTimers();
});

describe('store de flujo por tab', () => {
    it('cada tab tiene su propio store (no hay singleton)', async () => {
        const { flow, tabs, tabId } = await setup();
        const other = tabs.tabActions.open(flowTabPath('/ws/otro.flux'))!;
        expect(flow.getFlowStore(tabId)).not.toBe(flow.getFlowStore(other));
        expect(flow.getFlowStore(tabId)).toBe(flow.getFlowStore(tabId));
    });

    it('la carga es idempotente: volver al tab no descarta cambios sin guardar', async () => {
        const { store, flow, tabId } = await setup();
        await store.getState().loadWorkflow(FILE);
        expect(apiMock.getWorkflow).toHaveBeenCalledTimes(1);
        expect(flow.isFlowTabDirty(tabId)).toBe(false);

        store.getState().setWorkflowName('Editado');
        expect(flow.isFlowTabDirty(tabId)).toBe(true);

        await store.getState().loadWorkflow(FILE); // "volver al tab"
        expect(apiMock.getWorkflow).toHaveBeenCalledTimes(1);
        expect(store.getState().workflowName).toBe('Editado');
    });

    it('guardar limpia el estado "sin guardar"', async () => {
        const { store, flow, tabId } = await setup();
        await store.getState().loadWorkflow(FILE);
        store.getState().setDescription('nueva descripción');
        expect(flow.isFlowTabDirty(tabId)).toBe(true);

        await store.getState().saveWorkflow(FILE);
        expect(apiMock.saveWorkflow).toHaveBeenCalledWith(FILE, expect.objectContaining({ id: 'wf-1', description: 'nueva descripción' }));
        expect(flow.isFlowTabDirty(tabId)).toBe(false);
    });

    it('arrastrar un nodo marca cambios; mover y volver al mismo sitio no', async () => {
        const { store, flow, tabId } = await setup();
        await store.getState().loadWorkflow(FILE);
        const node = store.getState().nodes[0];

        store.getState().setNodes([{ ...node, position: { x: 300, y: 300 } }]);
        expect(flow.isFlowTabDirty(tabId)).toBe(true);
        store.getState().setNodes([{ ...node, position: { x: 10, y: 20 } }]);
        expect(flow.isFlowTabDirty(tabId)).toBe(false);
    });

    it('los cambios sin guardar sobreviven a un reinicio (borrador) si el archivo no cambió', async () => {
        vi.useFakeTimers();
        const first = await setup();
        await first.store.getState().loadWorkflow(FILE);
        first.store.getState().setWorkflowName('Borrador');
        vi.advanceTimersByTime(1000); // debounce del borrador

        // "reinicio": módulos nuevos, mismo localStorage
        const second = await setup();
        await second.store.getState().loadWorkflow(FILE);
        expect(second.store.getState().workflowName).toBe('Borrador');
        expect(second.flow.isFlowTabDirty(second.tabId)).toBe(true);
    });

    it('un borrador de un archivo que cambió en disco se descarta', async () => {
        vi.useFakeTimers();
        const first = await setup();
        await first.store.getState().loadWorkflow(FILE);
        first.store.getState().setWorkflowName('Borrador');
        vi.advanceTimersByTime(1000);

        apiMock.getWorkflow.mockImplementation(async () => ({ ...structuredClone(workflow), name: 'Cambiado fuera de la app' }));
        const second = await setup();
        await second.store.getState().loadWorkflow(FILE);
        expect(second.store.getState().workflowName).toBe('Cambiado fuera de la app');
        expect(second.flow.isFlowTabDirty(second.tabId)).toBe(false);
    });

    it('cerrar el tab libera el store y descarta su borrador', async () => {
        vi.useFakeTimers();
        const { store, flow, tabs, tabId } = await setup();
        await store.getState().loadWorkflow(FILE);
        store.getState().setWorkflowName('Borrador');
        vi.advanceTimersByTime(1000);
        expect(localStorage.getItem(`flux.draft.v1:${FILE}`)).not.toBeNull();

        tabs.tabActions.close(tabId);
        expect(localStorage.getItem(`flux.draft.v1:${FILE}`)).toBeNull();
        expect(flow.getFlowStore(tabId)).not.toBe(store); // se creó uno nuevo → el anterior se liberó
    });

    it('renombrar un nodo actualiza los que lo usan y rechaza nombres repetidos', async () => {
        const { store } = await setup();
        await store.getState().loadWorkflow(FILE);
        const [node] = store.getState().nodes;
        const config = { message: '{{n1.data.body}}' };
        store.getState().setNodes([node, { ...node, id: 'n2', data: { name: 'aviso', label: '', config } }]);

        expect(store.getState().renameNode('n1', 'aviso')).toContain('aviso');
        expect(store.getState().renameNode('n1', 'consulta')).toBeUndefined();
        expect(store.getState().nodes[0].data.name).toBe('consulta');
        expect(store.getState().nodes[1].data.config.message).toBe('{{consulta.data.body}}');
    });

    it('los ajustes de un nodo se guardan con el flujo', async () => {
        const { store, flow, tabId } = await setup();
        await store.getState().loadWorkflow(FILE);
        store.getState().updateNode('n1', { settings: { retries: 2 } });
        expect(flow.isFlowTabDirty(tabId)).toBe(true);
        await store.getState().saveWorkflow(FILE);
        expect(apiMock.saveWorkflow.mock.lastCall![1].nodes[0].settings).toEqual({ retries: 2 });
    });

    it('probar un nodo muestra lo que recibió y devolvió, y no deja cambios sin guardar', async () => {
        const { store, flow, tabId } = await setup();
        await store.getState().loadWorkflow(FILE);
        const data = () => store.getState().nodes[0].data;
        executionMock.testNode.mockImplementation(async (_, node_id) => {
            expect(data().testing).toBe(true);
            store.getState().updateNodeStatus({ node_id, status: 'running', input: { url: 'x' }, output: null, error: null });
            store.getState().updateNodeStatus({ node_id, status: 'success', input: null, output: { total: 4 }, error: null });
        });
        await store.getState().testNode('n1');
        expect(data()).toMatchObject({ testing: false, status: 'success', input: { url: 'x' }, output: { total: 4 } });
        expect(flow.isFlowTabDirty(tabId)).toBe(false);

        executionMock.testNode.mockRejectedValue(new Error('sin permiso'));
        await store.getState().testNode('n1');
        expect(data().status).toBeUndefined();
    });

    it('guardar activa un flujo recién programado, respeta la pausa y lo desactiva al pasarlo a manual', async () => {
        const { store } = await setup();
        const { getState } = store;
        const cron = (expression: string) => ({ type: 'cron' as const, expression });
        await getState().loadWorkflow(FILE);

        getState().setTrigger(cron('0 * * * *'));
        await getState().saveWorkflow();
        expect(schedulerMock.scheduleWorkflow).toHaveBeenCalledTimes(1);

        // El motor dice que no está activo: alguien lo pausó.
        getState().setTrigger(cron('5 * * * *'));
        await getState().saveWorkflow();
        expect(schedulerMock.scheduleWorkflow).toHaveBeenCalledTimes(1);

        const scheduled = [{ workflowId: 'wf-1', path: FILE, nextRun: null }];
        executionMock.getActiveWorkflows.mockResolvedValue({ executing: [], scheduled });
        await getState().setActive(true);
        expect(getState().schedule).toEqual(scheduled[0]);
        getState().setTrigger({ type: 'manual' });
        await getState().saveWorkflow();
        expect(schedulerMock.unscheduleWorkflow).toHaveBeenCalledWith('wf-1');
    });

    it('lo que se cambia mientras se guarda sigue sin guardar', async () => {
        const { store, flow, tabId } = await setup();
        await store.getState().loadWorkflow(FILE);
        store.getState().setDescription('uno');
        apiMock.saveWorkflow.mockImplementation(async () => store.getState().setDescription('dos'));
        await store.getState().saveWorkflow();
        expect(flow.isFlowTabDirty(tabId)).toBe(true);
    });

    it('una ejecución programada se ve en marcha y al terminar recarga el historial', async () => {
        const { store, flow } = await setup();
        await flow.setupFlowListeners();
        await store.getState().loadWorkflow(FILE);
        const emit = (status: string) => listeners.get('workflow://status')!({ payload: { workflow_id: 'wf-1', status } });

        emit('running');
        expect(store.getState().isExecuting).toBe(true);
        runsMock.list.mockResolvedValue([{ id: 'r1' }]);
        emit('success');
        await vi.waitFor(() => expect(store.getState().isExecuting).toBe(false));
        expect(store.getState().runs).toEqual([{ id: 'r1' }]);
    });

    it('duplicar copia la configuración con otro nombre, y quitar un nodo quita sus conexiones', async () => {
        const { store } = await setup();
        await store.getState().loadWorkflow(FILE);
        const copy = store.getState().duplicateNode('n1')!;
        store.getState().onConnect({ source: 'n1', target: copy, sourceHandle: null, targetHandle: null });
        expect(store.getState().nodes[1].data).toMatchObject({ name: 'http_1', label: 'HTTP (copia)', config: { url: 'https://a.test' } });
        expect(store.getState().nodes[1].data.config).not.toBe(store.getState().nodes[0].data.config);

        store.getState().removeNode('n1');
        expect(store.getState().nodes.map((n) => n.id)).toEqual([copy]);
        expect(store.getState().edges).toEqual([]);
    });

    it('un error de carga queda en el store (archivo borrado/fuera de workspace)', async () => {
        const { store } = await setup();
        apiMock.getWorkflow.mockRejectedValue({ code: 'STORAGE', message: 'El archivo no existe' });
        await store.getState().loadWorkflow(FILE);
        expect(store.getState().loadError).toBe('El archivo no existe');
        expect(store.getState().loaded).toBe(false);
    });
});
