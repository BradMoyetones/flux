import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NodeChangeset } from '@xyflow/react';
import { flowTabPath } from '@/shared/router/route-meta';

const workflow = {
    schemaVersion: 3,
    id: 'wf-1',
    name: 'Ventas',
    description: '',
    nodes: [{ id: 'n1', name: 'n1', type: 'http', label: 'HTTP', config: { url: 'https://a.test' }, position: { x: 10, y: 20 } }],
    edges: [],
    metadata: { total_executions: 0 },
};

const apiMock = vi.hoisted(() => ({
    getWorkflow: vi.fn(),
    saveWorkflow: vi.fn(),
    renameWorkflow: vi.fn(),
    upgradeWorkflow: vi.fn(),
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
    apiMock.upgradeWorkflow.mockReset().mockImplementation(async (doc) => structuredClone(doc));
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

    it('mover un nodo no cambia su contenido; configurarlo sí', async () => {
        const { store, flow } = await setup();
        await store.getState().loadWorkflow(FILE);
        const before = store.getState().nodes;

        store.getState().onNodesChange(new NodeChangeset([{ id: 'n1', type: 'position', position: { x: 90, y: 90 } }]));
        const moved = store.getState().nodes;
        expect(moved).not.toBe(before);
        expect(flow.sameContent(before, moved)).toBe(true);

        store.getState().updateNode('n1', { config: { url: 'https://b.test' } });
        expect(flow.sameContent(moved, store.getState().nodes)).toBe(false);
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
        await getState().loadWorkflow(FILE);

        const id = getState().addNode({ type: 'schedule', label: 'Horario', config: { expression: '0 * * * *' } });
        await getState().saveWorkflow();
        expect(schedulerMock.scheduleWorkflow).toHaveBeenCalledTimes(1);

        // El motor dice que no está activo: alguien lo pausó.
        getState().updateNode(id, { config: { expression: '5 * * * *' } });
        await getState().saveWorkflow();
        expect(schedulerMock.scheduleWorkflow).toHaveBeenCalledTimes(1);

        const scheduled = [{ workflowId: 'wf-1', path: FILE, nextRun: null }];
        executionMock.getActiveWorkflows.mockResolvedValue({ executing: [], scheduled });
        await getState().setActive(true);
        expect(getState().schedule).toEqual(scheduled[0]);
        getState().removeNode(id);
        await getState().saveWorkflow();
        expect(schedulerMock.unscheduleWorkflow).toHaveBeenCalledWith('wf-1');
    });

    it('si no se pudo programar, guardar lo corregido lo vuelve a intentar', async () => {
        const { store } = await setup();
        await store.getState().loadWorkflow(FILE);
        store.getState().addNode({ type: 'schedule', label: 'Horario', config: {} });
        schedulerMock.scheduleWorkflow.mockRejectedValueOnce(new Error('Falta un valor')).mockResolvedValue(undefined);
        await store.getState().saveWorkflow();
        await store.getState().saveWorkflow();
        expect(schedulerMock.scheduleWorkflow).toHaveBeenCalledTimes(2);
        expect(store.getState().savedRunningAlone).toBe(true);
    });

    it('un borrador de una versión anterior se convierte al formato del archivo', async () => {
        const node = { ...workflow.nodes[0], settings: {} };
        const old = { name: 'Ventas', description: '', trigger: { type: 'manual' }, nodes: [node], edges: [] };
        const draft = { base: JSON.stringify(old), doc: { ...old, description: 'sin guardar' } };
        localStorage.setItem(`flux.draft.v1:${FILE}`, JSON.stringify(draft));
        apiMock.upgradeWorkflow.mockImplementation(async ({ trigger: _, ...doc }) => ({ ...doc, schemaVersion: 3 }));

        const { store } = await setup();
        await store.getState().loadWorkflow(FILE);
        expect(apiMock.upgradeWorkflow).toHaveBeenCalledWith(expect.objectContaining({ schemaVersion: 2 }));
        expect(store.getState().description).toBe('sin guardar');
    });

    it('al ejecutar desde un disparador solo espera lo que cuelga de él', async () => {
        const { store } = await setup();
        await store.getState().loadWorkflow(FILE);
        const add = (type: string) => store.getState().addNode({ type, label: type, config: {} });
        const [schedule, after] = [add('schedule'), add('http')];
        store.getState().onConnect({ source: schedule, target: after, sourceHandle: null, targetHandle: null });
        await store.getState().executeWorkflow(schedule);
        expect(executionMock.executeWorkflow).toHaveBeenCalledWith(expect.anything(), schedule, {});
        expect(store.getState().nodes.map((n) => n.data.status)).toEqual([undefined, 'pending', 'pending']);
    });

    it('los datos de entrada: cada disparador da los suyos, y lo contestado vale hasta cambiar el dato', async () => {
        const { store, flow, tabId } = await setup();
        const { getState } = store;
        await getState().loadWorkflow(FILE);
        expect(getState().savedSnapshot).not.toContain('inputs');
        getState().setInputs([
            { key: 'sede', type: 'text', default: 'Norte' },
            { key: 'total', type: 'number', default: '' },
        ]);
        expect(flow.isFlowTabDirty(tabId)).toBe(true);
        getState().updateNode('n1', { config: { url: '{{input.sede}}/{{input.sede_2}}' } });
        const schedule = getState().addNode({ type: 'schedule', label: 'Horario', config: {}, settings: { inputs: { sede: 'Sur' } } });

        await getState().executeWorkflow(schedule, { sede: 'Sur', total: '3' });
        expect(executionMock.executeWorkflow).toHaveBeenLastCalledWith(expect.anything(), schedule, { sede: 'Sur', total: '3' });
        expect(getState().answers!.given).toEqual({ total: '3' });
        expect(getState().givenFor()).toEqual({});
        executionMock.testNode.mockResolvedValue(undefined);
        await getState().testNode('n1');
        expect(executionMock.testNode).toHaveBeenLastCalledWith(expect.anything(), 'n1', { sede: 'Sur', total: '3' });

        // Cambiar la clave llega a las expresiones y a los horarios; cambiar el tipo olvida el valor.
        getState().setInputs(
            [{ key: 'oficina', type: 'text', default: 'Norte' }, { key: 'total', type: 'toggle', default: false }],
            { from: 'sede', to: 'oficina' }
        );
        expect(getState().nodes[0].data.config.url).toBe('{{input.oficina}}/{{input.sede_2}}');
        expect(getState().givenFor(schedule)).toEqual({ oficina: 'Sur' });
        await getState().saveWorkflow();
        expect(apiMock.saveWorkflow.mock.lastCall![1].inputs).toHaveLength(2);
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
        const emit = (status: string) =>
            listeners.get('workflow://status')!({ payload: { workflow_id: 'wf-1', run_id: 'r1', status, from: null, others: false } });

        emit('running');
        expect(store.getState().isExecuting).toBe(true);
        expect(store.getState().nodes[0].data.status).toBe('pending');
        runsMock.list.mockResolvedValue([{ id: 'r1' }]);
        emit('success');
        await vi.waitFor(() => expect(store.getState().isExecuting).toBe(false));
        expect(store.getState().runs).toEqual([{ id: 'r1' }]);
    });

    it('con varias ejecuciones a la vez se sigue la última, hasta que acaban todas', async () => {
        const { store, flow } = await setup();
        await flow.setupFlowListeners();
        await store.getState().loadWorkflow(FILE);
        runsMock.list.mockResolvedValue([]);
        const emit = (name: string, payload: object) => listeners.get(`workflow://${name}`)!({ payload: { workflow_id: 'wf-1', ...payload } });
        const data = () => store.getState().nodes[0].data;

        emit('status', { run_id: 'a', status: 'running', from: null, others: false });
        emit('node-progress', { run_id: 'a', node_id: 'n1', done: 1, total: 5 });
        expect(data().progress).toEqual({ done: 1, total: 5 });
        emit('status', { run_id: 'b', status: 'running', from: null, others: true });
        expect(data().progress).toBeUndefined();
        emit('node-status', { run_id: 'a', node_id: 'n1', status: 'error', error: 'de la otra' });
        expect(data().status).toBe('pending');
        emit('node-status', { run_id: 'b', node_id: 'n1', status: 'running' });
        expect(data().status).toBe('running');

        executionMock.getActiveWorkflows.mockResolvedValue({ executing: ['wf-1'], scheduled: [] });
        emit('status', { run_id: 'b', status: 'success', from: null, others: true });
        await new Promise((resolve) => setTimeout(resolve));
        expect(store.getState().isExecuting).toBe(true);
        emit('status', { run_id: 'a', status: 'success', from: null, others: false });
        await vi.waitFor(() => expect(store.getState().isExecuting).toBe(false));
    });

    it('un nodo que se repite conserva lo que tardó su última vuelta cuando llega el resultado en conjunto', async () => {
        vi.useFakeTimers();
        const { store } = await setup();
        await store.getState().loadWorkflow(FILE);
        const tell = (status: 'running' | 'success') => store.getState().updateNodeStatus({ node_id: 'n1', status });
        tell('running');
        vi.advanceTimersByTime(20);
        tell('success');
        vi.advanceTimersByTime(5000);
        tell('success');
        expect(store.getState().nodes[0].data.ms).toBe(20);
    });

    it('las notas van aparte de los nodos, se guardan y se deshacen', async () => {
        vi.useFakeTimers();
        const { store, flow, tabId } = await setup();
        const { getState } = store;
        await getState().loadWorkflow(FILE);
        getState().addNote('group', { x: 0, y: 0, width: 500, height: 300 });
        const [group] = getState().notes;
        expect(flow.isFlowTabDirty(tabId)).toBe(true);
        vi.advanceTimersByTime(600);

        getState().onNodesChange(new NodeChangeset([{ type: 'position', id: group.id, position: { x: 100, y: 0 }, dragging: false }]));
        expect(getState().nodes.map((n) => n.position)).toEqual([{ x: 110, y: 20 }]);
        getState().updateNote(group.id, { text: 'Avisos' });
        expect(getState().notes[0]).toMatchObject({ selected: true, ariaLabel: 'Grupo: Avisos', data: { text: 'Avisos' } });
        await getState().saveWorkflow();
        expect(apiMock.saveWorkflow.mock.lastCall![1].notes).toEqual([expect.objectContaining({ kind: 'group', text: 'Avisos' })]);
        vi.advanceTimersByTime(600);

        // Quitar el grupo deja lo que tenía dentro.
        const { nodes } = getState();
        getState().onNodesChange(new NodeChangeset([{ type: 'remove', id: group.id }]));
        expect(getState().notes).toEqual([]);
        expect(getState().nodes).toBe(nodes);
        getState().undo();
        expect(getState().notes[0].data.text).toBe('Avisos');
        getState().undo();
        expect(getState().nodes[0].position).toEqual({ x: 10, y: 20 });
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

describe('deshacer y rehacer', () => {
    const settle = () => vi.advanceTimersByTime(600); // la pausa que cierra un paso

    it('quitar un nodo y deshacer lo devuelve con sus conexiones y su último resultado; rehacer lo vuelve a quitar', async () => {
        vi.useFakeTimers();
        const { store } = await setup();
        await store.getState().loadWorkflow(FILE);
        const copy = store.getState().duplicateNode('n1')!;
        store.getState().onConnect({ source: 'n1', target: copy, sourceHandle: null, targetHandle: null });
        store.getState().updateNodeStatus({ node_id: 'n1', status: 'success', output: { ok: true } });
        settle();

        store.getState().removeNode('n1');
        settle();
        store.getState().undo();
        expect(store.getState().nodes.map((n) => n.id)).toEqual(['n1', copy]);
        expect(store.getState().edges).toHaveLength(1);
        expect(store.getState().nodes[0].data.output).toEqual({ ok: true });

        store.getState().redo();
        expect(store.getState().nodes.map((n) => n.id)).toEqual([copy]);
        expect(store.getState().edges).toEqual([]);
    });

    it('un arrastre entero es un solo paso, y ejecutar no añade pasos', async () => {
        vi.useFakeTimers();
        const { store } = await setup();
        await store.getState().loadWorkflow(FILE);
        const node = store.getState().nodes[0];
        for (const x of [50, 120, 300]) store.getState().setNodes([{ ...node, position: { x, y: 20 } }]);
        store.getState().updateNodeStatus({ node_id: 'n1', status: 'running' });
        settle();
        expect(store.getState().past).toHaveLength(1);

        store.getState().undo();
        expect(store.getState().nodes[0].position).toEqual({ x: 10, y: 20 });
        expect(store.getState().past).toHaveLength(0);
    });

    it('lo que pasa entre beginStep y su cierre es un solo paso, aunque tenga pausas largas', async () => {
        vi.useFakeTimers();
        const { store } = await setup();
        await store.getState().loadWorkflow(FILE);
        const end = store.getState().beginStep();
        store.getState().duplicateNode('n1');
        settle();
        store.getState().setWorkflowName('Ventas con copia');
        settle();
        end();
        end(); // cerrar dos veces no hace nada

        expect(store.getState().past).toHaveLength(1);
        store.getState().undo();
        expect(store.getState().nodes.map((n) => n.id)).toEqual(['n1']);
        expect(store.getState().workflowName).toBe('Ventas');
    });

    it('deshacer en mitad de una ráfaga la deshace entera; cambiar algo después ya no deja rehacer', async () => {
        vi.useFakeTimers();
        const { store } = await setup();
        await store.getState().loadWorkflow(FILE);
        store.getState().setWorkflowName('Ven');
        store.getState().setWorkflowName('Ventas 2');
        store.getState().undo();
        expect(store.getState().workflowName).toBe('Ventas');
        expect(store.getState().future).toHaveLength(1);

        store.getState().setDescription('otra cosa');
        expect(store.getState().future).toHaveLength(0);
    });

    it('descartar vuelve a lo guardado y se puede deshacer', async () => {
        vi.useFakeTimers();
        const { store, flow, tabId } = await setup();
        await store.getState().loadWorkflow(FILE);
        store.getState().updateNode('n1', { config: { url: 'https://b.test' } });
        store.getState().revert();
        expect(flow.isFlowTabDirty(tabId)).toBe(false);
        expect(store.getState().nodes[0].data.config).toEqual({ url: 'https://a.test' });

        store.getState().undo();
        expect(flow.isFlowTabDirty(tabId)).toBe(true);
        expect(store.getState().nodes[0].data.config).toEqual({ url: 'https://b.test' });
    });

    it('un borrador restaurado se puede deshacer hasta lo que hay en disco', async () => {
        vi.useFakeTimers();
        const first = await setup();
        await first.store.getState().loadWorkflow(FILE);
        first.store.getState().setWorkflowName('Borrador');
        vi.advanceTimersByTime(1000);

        const second = await setup();
        await second.store.getState().loadWorkflow(FILE);
        expect(second.store.getState().workflowName).toBe('Borrador');
        second.store.getState().undo();
        expect(second.store.getState().workflowName).toBe('Ventas');
    });
});
