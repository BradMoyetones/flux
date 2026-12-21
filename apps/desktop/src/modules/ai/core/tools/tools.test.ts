import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NodeField, NodeSpec } from '@flux/api';
import { flowTabPath } from '@/shared/router/route-meta';

const workflow = {
    id: 'wf-1',
    name: 'Precios',
    description: '',
    nodes: [
        { id: 'a', name: 'pedir', type: 'http', label: 'Pedir', config: { url: 'https://a.test', token: 's3creto' }, position: { x: 0, y: 0 } },
        { id: 'b', name: 'decidir', type: 'if', label: 'Decidir', config: {}, position: { x: 272, y: 0 } },
    ],
    edges: [{ id: 'e1', source: 'a', target: 'b' }],
    metadata: { total_executions: 0 },
};

const nextRun = vi.hoisted(() => vi.fn());
vi.mock('@flux/api', () => ({
    api: {
        workflows: { getWorkflow: vi.fn(async () => structuredClone(workflow)) },
        scheduler: { nextRun },
        events: { listen: vi.fn() },
    },
}));

const base = { label: '', required: false, help: null, placeholder: null, example: false, browse: null, section: null, when: [] };
const spec = (type: string, fields: NodeField[], extra: Partial<NodeSpec> = {}): NodeSpec => ({
    type,
    label: type,
    version: 1,
    description: '',
    icon: '',
    color: '',
    category: { label: '', icon: '' },
    summary: [],
    fields,
    outputs: [],
    outputsFrom: null,
    import: null, connector: null,
    external: false,
    trigger: false,
    repeats: false,
    settings: [
        { ...base, key: 'retries', kind: 'number', min: 0, default: 0 },
        {
            ...base,
            key: 'onError',
            kind: 'select',
            default: 'stop',
            options: ['stop', 'continue', 'branch'].map((value) => ({ value, label: value })),
            retired: [],
        },
    ],
    ...extra,
});
const specs = [
    spec(
        'http',
        [
            { ...base, key: 'url', label: 'URL', kind: 'text', multiline: false, default: '', required: true },
            { ...base, key: 'token', kind: 'secret', default: '' },
        ],
        { external: true }
    ),
    spec('if', [{ ...base, key: 'left', label: 'Valor', kind: 'text', multiline: false, default: '' }], {
        outputs: [{ id: 'yes', label: 'Sí' }, { id: 'no', label: 'No' }],
    }),
    spec(
        'schedule',
        [{ ...base, key: 'expression', label: 'Cron', kind: 'custom', component: 'cron', default: '0 * * * *' }],
        { trigger: true, settings: [] }
    ),
    spec('repeat', [], { repeats: true, outputs: [{ id: 'each', label: 'Cada uno' }, { id: 'done', label: 'Al terminar' }] }),
    spec('subflow', [
        { ...base, key: 'workflowId', kind: 'custom', component: 'workflow', default: '' },
        { ...base, key: 'workflowName', kind: 'hidden', default: null },
        { ...base, key: 'inputs', kind: 'workflowInputs', workflow: 'workflowId', default: [] },
    ]),
];
const workflows = [
    { id: 'wf-1', name: 'Precios', path: '', inputs: [] },
    { id: 'wf-2', name: 'Avisar', path: '', inputs: [{ key: 'cliente', type: 'text' as const }] },
];

async function setup() {
    vi.resetModules();
    const { tabActions } = await import('@/shared/state/tabs');
    const { getFlowStore } = await import('@/modules/flows/core/use-flow-store');
    const tools = await import('./index');
    const flow = getFlowStore(tabActions.open(flowTabPath('/ws/precios.flux'))!);
    await flow.getState().loadWorkflow('/ws/precios.flux');
    const reveal = vi.fn();
    const ctx = { flow, specs, reveal, variables: async () => [], workflows: async () => workflows };
    const call = async (name: string, input: unknown) => {
        const tool = tools.FLOW_TOOLS.find((t) => t.name === name)!;
        return tool.run(tool.input.parse(input), ctx);
    };
    return { flow, tools, ctx, call, reveal };
}

beforeEach(() => {
    localStorage.clear();
    nextRun.mockReset();
});

describe('herramientas del asistente sobre el flujo', () => {
    it('lee el flujo por nombres y sin enseñar los secretos escritos a mano', async () => {
        const { call } = await setup();
        const { content } = await call('get_flow', {});
        expect(content).toMatchObject({
            name: 'Precios',
            nodes: [{ name: 'pedir', config: { url: 'https://a.test', token: '••••' } }, { name: 'decidir' }],
            connections: [{ from: 'pedir', to: 'decidir' }],
        });
    });

    it('añade un nodo tras una salida concreta, lo conecta y lo marca; sin salida elegida, explica cuáles hay', async () => {
        const { call, flow, reveal } = await setup();
        await expect(call('add_node', { type: 'http', after: 'decidir' })).rejects.toThrow('set port to one of yes (Sí), no (No)');
        expect(flow.getState().nodes).toHaveLength(2);

        const { content } = await call('add_node', { type: 'http', after: 'decidir', port: 'no', config: { url: '{{pedir.url}}' } });
        const added = flow.getState().nodes[2];
        expect(content).toEqual({ name: added.data.name, notes: [] });
        expect(added.data).toMatchObject({ ai: 'new', config: { url: '{{pedir.url}}' } });
        expect(added.position).toEqual({ x: 544, y: 70 });
        expect(flow.getState().edges.at(-1)).toMatchObject({ source: 'b', target: added.id, sourceHandle: 'no' });
        expect(reveal).toHaveBeenCalledWith(added.id, 'config');
    });

    it('no inventa: un tipo o un campo que no existen fallan sin tocar el flujo', async () => {
        const { call, flow } = await setup();
        await expect(call('add_node', { type: 'gmail' })).rejects.toThrow('The types are: http, if, schedule, repeat, subflow');
        await expect(call('update_node', { node: 'pedir', config: { method: 'GET' } })).rejects.toThrow('Its fields are: url, token');
        await expect(call('update_node', { node: 'nadie' })).rejects.toThrow('The nodes are: pedir, decidir');
        expect(flow.getState().nodes).toHaveLength(2);
    });

    it('cambia solo lo indicado, enseña la diferencia y renombra también las expresiones', async () => {
        const { call, flow } = await setup();
        await call('update_node', { node: 'decidir', config: { left: '{{pedir.precio}}' } });
        const result = await call('update_node', { node: 'pedir', name: 'consulta', config: { url: 'https://b.test' }, settings: { retries: 2 } });
        expect(result.diff).toEqual([
            { key: 'name', field: 'Nombre', before: 'pedir', after: 'consulta' },
            { key: 'url', field: 'URL', before: 'https://a.test', after: 'https://b.test' },
            { key: 'retries', field: 'retries', before: '—', after: '2' },
        ]);
        const [pedir, decidir] = flow.getState().nodes;
        expect(pedir.data).toMatchObject({ name: 'consulta', ai: 'changed', settings: { retries: 2 } });
        expect(decidir.data.config.left).toBe('{{consulta.precio}}');
    });

    it('«Si falla» es una salida más mientras esté puesta; al quitarla se va lo que salía por ella', async () => {
        const { call, flow } = await setup();
        await expect(call('add_node', { type: 'http', after: 'pedir', port: 'error' })).rejects.toThrow('single output');
        await call('update_node', { node: 'pedir', settings: { onError: 'branch' } });
        await call('add_node', { type: 'http', after: 'pedir', port: 'error' });
        await expect(call('connect', { from: 'pedir', to: 'decidir', port: 'otra' })).rejects.toThrow('none (its normal output), error (Si falla)');
        expect(flow.getState().edges.map((e) => e.sourceHandle ?? null)).toEqual([null, 'error']);

        await call('update_node', { node: 'pedir', settings: { onError: 'stop' } });
        expect(flow.getState().edges.map((e) => e.id)).toEqual(['e1']);
        flow.getState().undo();
        expect(flow.getState().edges).toHaveLength(2);
        expect(flow.getState().nodes[0].data.settings).toEqual({ onError: 'branch' });
    });

    it('no crea ciclos ni conexiones repetidas, y avisa al quitar un nodo que otros usan', async () => {
        const { call, flow } = await setup();
        await expect(call('connect', { from: 'decidir', to: 'pedir', port: 'yes' })).rejects.toThrow('would create a cycle');
        await call('connect', { from: 'pedir', to: 'decidir' });
        expect(flow.getState().edges).toHaveLength(1);

        await call('update_node', { node: 'decidir', config: { left: '{{ pedir.precio }}' } });
        const { content } = await call('remove_node', { node: 'pedir' });
        expect(content).toEqual({ removed: 'pedir', stillUsedBy: ['decidir'] });
        expect(flow.getState().edges).toEqual([]);
    });

    it('lo que se repite no se mezcla con lo de fuera', async () => {
        const { call } = await setup();
        await call('add_node', { type: 'repeat', after: 'pedir' });
        const { content } = await call('add_node', { type: 'http', after: 'repeat_1', port: 'each' });
        const { name } = content as { name: string };
        await expect(call('connect', { from: 'decidir', to: name, port: 'yes' })).rejects.toThrow('from port "done"');
        await call('connect', { from: 'repeat_1', to: 'decidir', port: 'done' });
    });

    it('elige otro flujo por su nombre y comprueba los datos que pide', async () => {
        const { call, flow } = await setup();
        expect((await call('list_workflows', {})).content).toEqual([{ id: 'wf-2', name: 'Avisar', inputs: [{ key: 'cliente', type: 'text' }] }]);
        const add = (config: object) => call('add_node', { type: 'subflow', config });
        await expect(add({ workflowId: 'Precios' })).rejects.toThrow('The flows are: Avisar');
        await expect(add({ workflowId: 'Avisar', inputs: { total: 1 } })).rejects.toThrow('Its inputs are: cliente');
        expect(flow.getState().nodes).toHaveLength(2);
        await add({ workflowId: 'Avisar', inputs: { cliente: '{{pedir.nombre}}' } });
        expect(flow.getState().nodes[2].data.config).toMatchObject({
            workflowId: 'wf-2',
            workflowName: 'Avisar',
            inputs: [{ key: 'cliente', value: '{{pedir.nombre}}' }],
        });
    });

    it('programa con un cron válido y rechaza uno que el motor no entiende', async () => {
        const { call, flow } = await setup();
        nextRun.mockRejectedValueOnce({ message: 'Cron no válido' }).mockResolvedValueOnce('2026-12-21T09:00:00Z');
        await expect(call('add_node', { type: 'schedule', config: { expression: 'cada día' } })).rejects.toThrow('Cron no válido');
        expect(flow.getState().nodes).toHaveLength(2);

        const { content } = await call('add_node', { type: 'schedule', config: { expression: '0 9 * * 1-5' } });
        // Queda delante de lo que ya había, y nada puede ir antes que él.
        expect(content).toMatchObject({ nextRun: '2026-12-21T09:00:00Z', connectedTo: ['pedir'] });
        const added = flow.getState().nodes[2];
        expect(added.position).toEqual({ x: -272, y: 0 });
        await expect(call('connect', { from: 'decidir', to: added.data.name, port: 'yes' })).rejects.toThrow('nothing can go before it');
    });

    it('declara los datos de entrada y le da valores a un horario, pero no a otro nodo', async () => {
        const { call, flow } = await setup();
        await expect(call('update_flow', { inputs: [{ key: 'Código', type: 'text' }] })).rejects.toThrow('not a valid input key');
        await call('update_flow', { inputs: [{ key: 'sede', type: 'text', default: 'Norte' }, { key: 'avisar', type: 'toggle' }] });
        expect(flow.getState().inputs[1]).toEqual({ key: 'avisar', type: 'toggle', default: false });
        expect((await call('get_flow', {})).content).toMatchObject({ inputs: [{ key: 'sede' }, { key: 'avisar' }] });

        nextRun.mockResolvedValue(null);
        await call('add_node', { type: 'schedule', config: { expression: '0 9 * * *' } });
        const { name } = flow.getState().nodes[2].data;
        const given = () => flow.getState().nodes[2].data.settings?.inputs;
        await expect(call('update_node', { node: name, inputs: { otra: 1 } })).rejects.toThrow('no input "otra"');
        await expect(call('update_node', { node: 'pedir', inputs: { sede: 'Sur' } })).rejects.toThrow('Only a trigger node');
        await call('update_node', { node: name, inputs: { sede: 'Sur' } });
        expect(given()).toEqual({ sede: 'Sur' });
        await call('update_node', { node: name, inputs: { sede: null } });
        expect(given()).toEqual({});
    });

    it('pide permiso para editar siempre y para probar solo lo que sale de Flux', async () => {
        const { tools, ctx } = await setup();
        const tool = (name: string) => tools.FLOW_TOOLS.find((t) => t.name === name)!;
        expect(tool('get_flow').approval).toBeUndefined();
        expect(tool('remove_node').approval?.({ node: 'pedir' }, ctx)).toBe('edit');
        expect(tool('run_node').approval?.({ node: 'pedir' }, ctx)).toBe('run');
        expect(tool('run_node').approval?.({ node: 'decidir' }, ctx)).toBeUndefined();
    });

    it('describe cada herramienta con su JSON Schema', async () => {
        const { tools } = await setup();
        const add = tools.toolSpecs(tools.FLOW_TOOLS).find((t) => t.name === 'add_node')!;
        expect(add.inputSchema).toMatchObject({ type: 'object', required: ['type'], properties: { after: { type: 'string' } } });
        expect(add.inputSchema).not.toHaveProperty('$schema');
    });
});
