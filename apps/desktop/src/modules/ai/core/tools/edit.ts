import { z } from 'zod';
import { api, type KeyValueRow, type NodeFieldChoice, type NodeSpec } from '@flux/api';
import { boxOf, reaches } from '@/modules/flows/core/connections';
import { tidyFlow } from '@/modules/flows/core/flow-actions';
import type { AppNode } from '@/modules/flows/core/flow-document';
import { givenBy, toInputKey } from '@/modules/flows/core/inputs';
import { arrangeNodes } from '@/modules/flows/core/layout';
import { mixedLoop } from '@/modules/flows/core/loops';
import { frameOf, freeSpot, NOTE_COLORS, NOTE_SIZE } from '@/modules/flows/core/notes';
import { configureNode, nodeOutputs } from '@/modules/flows/core/outputs';
import { nodeNameError } from '@/modules/flows/core/node-names';
import { isAutomatic, leadWith, SCHEDULE } from '@/modules/flows/core/triggers';
import { defaultConfig, newConfig, nodeLabel } from '@/modules/flows/plugins/specs';
import { errorMessage } from '@/shared/utils/error-message';
import { applyConfig } from './config';
import { findNode, markNode, shown, specOf } from './shared';
import { defineTool, ToolError, type Approval, type FieldDiff, type ToolContext } from './types';
import { withWorkflow } from './workflows';

const edit = (): Approval => ({ kind: 'edit' });

const configInput = z
    .record(z.string(), z.unknown())
    .describe('Config fields, with the keys and values its node type accepts. null resets a field to its default.');

const importInput = z
    .string()
    .optional()
    .describe('Fills the whole node from a text, if its type accepts it (a complete cURL command for "http"). What you also pass in config wins');

const positionInput = z.object({ x: z.number(), y: z.number() }).describe('Place on the canvas, in pixels. Nodes are 224 wide and about 110 high');

export const addNode = defineTool({
    name: 'add_node',
    doing: 'Añadiendo un nodo',
    description:
        'Adds a node to the flow. With `after`, places it after that node and connects them. Returns its name, the one used in {{name.path}} expressions, and notes anything it is missing.',
    input: z.object({
        type: z.string().describe('Node type, one from the catalog'),
        label: z.string().optional().describe('Title shown on the canvas. Defaults to the type label'),
        config: configInput.optional(),
        after: z.string().optional().describe('Name of the node it goes after'),
        port: z.string().optional().describe('If `after` has several outputs, which one it leaves from (for example yes or no)'),
        import: importInput,
        position: positionInput.optional().describe('Only if the person cares about the place: without it, it goes where it fits'),
    }),
    approval: async ({ type, config, import: text }, ctx) => {
        const spec = specOf(ctx, type);
        const base = newConfig(spec);
        return { kind: 'edit', ...changesOf(diffOf(spec.fields, base, (await planConfig(spec, base, text, config)).config)) };
    },
    title: ({ label, type }) => `Añadir ${label ?? nodeLabel(type)}`,
    run: async ({ type, label, config, after, port, import: text, position }, ctx) => {
        const spec = specOf(ctx, type);
        const change = await planConfig(spec, newConfig(spec), text, config);
        if (after && spec.trigger) throw new ToolError(`${type} starts the flow: it cannot go after a node`);
        const previous = after ? findNode(ctx, after) : undefined;
        const handle = previous ? sourcePort(ctx, previous, port) : null;
        const next = await nextRun(type, change.config);
        const ready = await withWorkflow(ctx, spec, change.config);

        const id = ctx.flow.getState().addNode({
            type,
            label: label ?? spec.label,
            config: ready,
            version: spec.version,
            position,
        });
        if (previous) connect(ctx, previous, findNode(ctx, id), handle);
        const connected = spec.trigger ? leadWith(ctx.flow, ctx.specs, id, !position).map((n) => n.data.name) : [];
        if (position) ctx.placed.add(id);
        else if (!spec.trigger) arrangeNodes(ctx.flow, [id], ctx.specs);
        markNode(ctx, id, 'new');
        ctx.reveal(id, 'config');
        return {
            content: {
                name: findNode(ctx, id).data.name,
                notes: change.notes,
                ...(connected.length && { connectedTo: connected }),
                ...next,
            },
        };
    },
});

export const updateNode = defineTool({
    name: 'update_node',
    doing: 'Preparando un cambio',
    description:
        'Changes a node: its title, its name (also in the expressions that use it), config fields, its common settings (retries, what to do on failure) or its place on the canvas. Only the fields you pass change; with `import`, the whole config is replaced by what the text says.',
    input: z.object({
        node: z.string().describe('Node name'),
        label: z.string().optional(),
        name: z.string().optional().describe('New name: letters, digits and _'),
        config: configInput.optional(),
        settings: configInput.optional().describe('Settings every node has'),
        inputs: z
            .record(z.string(), z.unknown())
            .optional()
            .describe('Only for a trigger node that fires by itself (not "manual"): the values it gives to the inputs of the flow. null goes back to the default.'),
        import: importInput,
        position: positionInput.optional(),
    }),
    approval: async (input, ctx) => ({ kind: 'edit', ...changesOf((await planUpdate(input, ctx)).changes) }),
    title: ({ node }) => `Cambiar ${node}`,
    run: async (input, ctx) => {
        const { node, spec, fields, common, given, ready, changes, renamed } = await planUpdate(input, ctx);
        const { label, name, position } = input;
        const next = ready !== node.data.config ? await nextRun(spec.type, fields.config) : {};
        const diff = changes.map(inLine);
        configureNode(ctx.flow, ctx.specs, node.id, {
            ...(label !== undefined && { label }),
            config: ready,
            settings: given ? { ...common.config, inputs: given } : common.config,
        });
        // Al final: también cambia las expresiones que lo usan, las de este nodo incluidas.
        if (renamed) ctx.flow.getState().renameNode(node.id, name!);
        if (position) moveNode(ctx, node.id, position);
        markNode(ctx, node.id, 'changed');
        ctx.reveal(node.id, 'config');
        return { content: { changed: diff.map((d) => d.key), notes: [...fields.notes, ...common.notes], ...next }, diff };
    },
});

interface NodeChange {
    node: string;
    label?: string;
    name?: string;
    config?: Record<string, unknown>;
    settings?: Record<string, unknown>;
    inputs?: Record<string, unknown>;
    import?: string;
}

/** Cómo quedaría el nodo, ya comprobado. Lo mismo se enseña al pedir permiso y se aplica después. */
async function planUpdate({ node: ref, label, name, config, settings, inputs, import: text }: NodeChange, ctx: ToolContext) {
    const node = findNode(ctx, ref);
    const spec = specOf(ctx, node.type);
    const common = applyConfig(spec.settings, node.data.settings ?? {}, settings ?? {});
    const given = withInputs(ctx, node, inputs);
    const renamed = name !== undefined && name !== node.data.name;
    const problems = [
        ...common.problems,
        ...(renamed ? [nodeNameError(name, node.id, ctx.flow.getState().nodes)].filter((e) => e !== undefined) : []),
    ];
    const fields = await planConfig(spec, node.data.config, text, config, problems);
    const ready = config || text ? await withWorkflow(ctx, spec, fields.config) : node.data.config;
    const changes: Change[] = [
        ...(renamed ? [{ key: 'name', field: 'Nombre', before: node.data.name, after: name }] : []),
        ...(label !== undefined && label !== node.data.label ? [{ key: 'label', field: 'Título', before: node.data.label, after: label }] : []),
        ...diffOf(spec.fields, node.data.config, ready),
        ...diffOf(spec.settings, node.data.settings ?? {}, common.config),
        ...(given ? diffOf([], givenBy(node), given) : []),
    ];
    return { node, spec, fields, common, given, ready, changes, renamed };
}

/** La configuración que resulta de un texto importado y de los campos dados. Falla con todo lo que no vale, junto. */
async function planConfig(
    spec: NodeSpec,
    current: Record<string, unknown>,
    text: string | undefined,
    patch: Record<string, unknown> = {},
    others: string[] = []
) {
    if (text && !spec.import) throw new ToolError(`${spec.type} cannot be filled from a text: use config`);
    const imported = text
        ? await api.nodes.import(spec.type, text).catch((e) => {
              throw new ToolError(`The text could not be imported: ${errorMessage(e)}`);
          })
        : undefined;
    const change = applyConfig(spec.fields, imported ? { ...defaultConfig(spec), ...imported } : current, patch);
    const problems = [...change.problems, ...others];
    if (problems.length) throw new ToolError(problems.join('\n'));
    return change;
}

function moveNode(ctx: ToolContext, id: string, position: { x: number; y: number }) {
    const at = { x: Math.round(position.x), y: Math.round(position.y) };
    const { nodes, setNodes } = ctx.flow.getState();
    setNodes(nodes.map((n) => (n.id === id ? { ...n, position: at } : n)));
    ctx.placed.add(id);
}

export const removeNode = defineTool({
    name: 'remove_node',
    doing: 'Quitando un nodo',
    description: 'Removes a node from the flow, with its connections. Reports the nodes that used its data.',
    input: z.object({ node: z.string().describe('Node name') }),
    approval: edit,
    title: ({ node }) => `Quitar ${node}`,
    run: ({ node: ref }, ctx) => {
        const node = findNode(ctx, ref);
        ctx.flow.getState().removeNode(node.id);
        const usage = new RegExp(`\\{\\{\\s*${node.data.name}[.\\s}]`);
        const users = ctx.flow
            .getState()
            .nodes.filter((n) => usage.test(JSON.stringify(n.data.config)))
            .map((n) => n.data.name);
        return { content: { removed: node.data.name, ...(users.length && { stillUsedBy: users }) } };
    },
});

export const connectNodes = defineTool({
    name: 'connect',
    doing: 'Conectando nodos',
    description: "Connects one node's output to another's input: the second runs after it and can use its data.",
    input: z.object({
        from: z.string().describe('Source node name'),
        to: z.string().describe('Target node name'),
        port: z.string().optional().describe('If the source has several outputs, which one it leaves from (for example yes or no)'),
    }),
    approval: edit,
    title: ({ from, to }) => `Conectar ${from} → ${to}`,
    run: ({ from, to, port }, ctx) => {
        const source = findNode(ctx, from);
        connect(ctx, source, findNode(ctx, to), sourcePort(ctx, source, port));
        return { content: 'Connected' };
    },
});

export const disconnectNodes = defineTool({
    name: 'disconnect',
    doing: 'Desconectando nodos',
    description: 'Removes the connection between two nodes.',
    input: z.object({ from: z.string(), to: z.string() }),
    approval: edit,
    title: ({ from, to }) => `Desconectar ${from} → ${to}`,
    run: ({ from, to }, ctx) => {
        const [source, target] = [findNode(ctx, from), findNode(ctx, to)];
        const { edges, setEdges } = ctx.flow.getState();
        const kept = edges.filter((e) => !(e.source === source.id && e.target === target.id));
        if (kept.length === edges.length) throw new ToolError(`${from} and ${to} were not connected`);
        setEdges(kept);
        return { content: 'Disconnected' };
    },
});

export const updateFlow = defineTool({
    name: 'update_flow',
    doing: 'Cambiando el flujo',
    description:
        "Changes the flow's name, its description, the inputs it asks for when it starts or what happens if it is started while it is still running.",
    input: z.object({
        name: z.string().optional(),
        description: z.string().optional(),
        inputs: z
            .array(
                z.object({
                    key: z.string().describe('Lowercase letters, digits and _'),
                    type: z.enum(['text', 'number', 'toggle']),
                    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
                })
            )
            .optional()
            .describe('The whole list: an input you leave out is removed'),
        overlap: z.enum(['skip', 'queue', 'parallel']).optional().describe('If it is already running: do not run, wait in line or run at the same time'),
    }),
    approval: ({ name, description, inputs, overlap }, ctx) => {
        const s = ctx.flow.getState();
        const after = { name, description, inputs, overlap };
        const before = { name: s.workflowName, description: s.description, inputs: s.inputs, overlap: s.overlap };
        const given = Object.entries(after).filter(([, value]) => value !== undefined);
        return { kind: 'edit', ...changesOf(diffOf(FLOW_FIELDS, before, { ...before, ...Object.fromEntries(given) })) };
    },
    title: () => 'Cambiar el flujo',
    run: ({ name, description, inputs, overlap }, ctx) => {
        const { setWorkflowName, setDescription, setInputs, setOverlap } = ctx.flow.getState();
        const keys = inputs?.map((i) => i.key) ?? [];
        const wrong = keys.find((key, i) => toInputKey(key) !== key || !key || keys.indexOf(key) !== i);
        if (wrong !== undefined)
            throw new ToolError(`"${wrong}" is not a valid input key: use lowercase letters, digits and _, without repeating`);
        if (inputs) setInputs(inputs.map((i) => ({ ...i, default: i.default ?? (i.type === 'toggle' ? false : '') })));
        if (name?.trim()) setWorkflowName(name.trim());
        if (description !== undefined) setDescription(description);
        if (overlap) setOverlap(overlap);
        return { content: 'Done' };
    },
});

const FLOW_FIELDS = [
    { key: 'name', label: 'Nombre' },
    { key: 'description', label: 'Descripción' },
    { key: 'inputs', label: 'Datos de entrada' },
    { key: 'overlap', label: 'Si ya está en marcha' },
];

export const arrange = defineTool({
    name: 'arrange',
    doing: 'Ordenando el flujo',
    description: 'Places every node of the flow in order, without overlaps. The nodes you add are already placed: use it when the person asks to tidy the canvas.',
    input: z.object({ direction: z.enum(['right', 'down']).optional().describe('Where the flow goes. right by default') }),
    approval: edit,
    title: () => 'Ordenar el flujo',
    run: ({ direction = 'right' }, ctx) => {
        tidyFlow(ctx.flow, ctx.specs, direction);
        for (const node of ctx.flow.getState().nodes) ctx.placed.add(node.id);
        return { content: 'Done' };
    },
});

export const setNote = defineTool({
    name: 'set_note',
    doing: 'Escribiendo una nota',
    description:
        'Adds a note or a group to the canvas or, with `id`, changes one. They only explain the flow to people. A group frames the nodes in `around` and its text is its title. Returns its id.',
    input: z.object({
        id: z.string().optional().describe('The one to change, from get_flow'),
        kind: z.enum(['note', 'group']).optional().describe('Only for a new one. note by default'),
        text: z.string().optional(),
        color: z.enum(Object.keys(NOTE_COLORS) as [string, ...string[]]).optional(),
        around: z.array(z.string()).optional().describe('Names of the nodes a group frames, or that a note goes above'),
        position: positionInput.optional(),
        width: z.number().min(80).optional(),
        height: z.number().min(40).optional(),
    }),
    approval: ({ text }) => ({ kind: 'edit', ...changesOf(text === undefined ? [] : [{ key: 'text', field: 'Texto', before: '', after: text }]) }),
    title: ({ id, kind }) => (id ? 'Cambiar una nota' : kind === 'group' ? 'Añadir un grupo' : 'Añadir una nota'),
    run: ({ id, kind = 'note', text, color, around = [], position, width, height }, ctx) => {
        const { nodes, notes, addNote, updateNote, setNotes } = ctx.flow.getState();
        const existing = notes.find((n) => n.id === id);
        if (id && !existing) throw new ToolError(`There is no note "${id}". See them with get_flow`);
        const group = existing ? existing.type === 'canvas-group' : kind === 'group';
        const members = around.map((name) => boxOf(findNode(ctx, name)));
        const frame = members.length ? frameOf(members) : undefined;
        const size = { ...(width && { width }), ...(height && { height }) };

        if (!existing) {
            const own = { ...NOTE_SIZE[kind], ...size };
            const above = frame && { ...own, x: frame.x, y: frame.y - own.height };
            const box = (group ? frame : above) ?? { x: 0, y: 0, ...own };
            const taken = [...nodes, ...notes].map(boxOf);
            addNote(kind, position ? { ...own, ...position } : group && frame ? frame : freeSpot(box, taken));
        } else if (position || frame || width || height) {
            const place = group && frame ? { position: { x: frame.x, y: frame.y }, width: frame.width, height: frame.height } : {};
            const next = { ...existing, ...place, ...size, ...(position && { position }), measured: undefined };
            setNotes(notes.map((n) => (n.id === id ? next : n)));
        }
        const target = id ?? ctx.flow.getState().notes.at(-1)!.id;
        updateNote(target, { ...(text !== undefined && { text }), ...(color && { color }) });
        return { content: { id: target } };
    },
});

export const removeNote = defineTool({
    name: 'remove_note',
    doing: 'Quitando una nota',
    description: 'Removes a note or a group from the canvas. The nodes inside a group stay.',
    input: z.object({ id: z.string().describe('From get_flow') }),
    approval: edit,
    title: () => 'Quitar una nota',
    run: ({ id }, ctx) => {
        const { notes, removeNote } = ctx.flow.getState();
        if (!notes.some((n) => n.id === id)) throw new ToolError(`There is no note "${id}". See them with get_flow`);
        removeNote(id);
        return { content: 'Removed' };
    },
});

const HISTORY = { undo: 'Deshacer el último cambio', redo: 'Rehacer el último cambio', discard: 'Volver a lo guardado' };

export const undoChanges = defineTool({
    name: 'undo',
    doing: 'Deshaciendo cambios',
    description:
        'Undoes or redoes the last step of changes on the canvas, or discards everything that is not saved. All you did in this reply counts as one step.',
    input: z.object({ action: z.enum(['undo', 'redo', 'discard']) }),
    approval: edit,
    title: ({ action }) => HISTORY[action],
    run: ({ action }, ctx) => {
        const { past, future, undo, redo, revert } = ctx.flow.getState();
        if (action !== 'discard' && !(action === 'undo' ? past : future).length) throw new ToolError(`There is nothing to ${action}`);
        ({ undo, redo, discard: revert })[action]();
        return { content: 'Done. Read the flow again with get_flow before changing it' };
    },
});

/** Un horario que el motor no entiende no se pone; uno válido dice cuándo saltaría. */
async function nextRun(type: string, config: Record<string, unknown>): Promise<{ nextRun?: string | null }> {
    if (type !== SCHEDULE) return {};
    const next = await api.scheduler.nextRun(config).catch((e) => {
        throw new ToolError(errorMessage(e));
    });
    return { nextRun: next };
}

/** Los datos de entrada que da un disparador que empieza solo, con los cambios de `patch`. */
function withInputs(ctx: ToolContext, node: AppNode, patch: Record<string, unknown> | undefined) {
    if (!patch) return undefined;
    if (!isAutomatic(node)) throw new ToolError('Only a trigger node that fires by itself gives values to the inputs of the flow');
    const keys = ctx.flow.getState().inputs.map((i) => i.key);
    const unknown = Object.keys(patch).find((key) => !keys.includes(key));
    if (unknown) throw new ToolError(`The flow has no input "${unknown}". Its inputs are: ${keys.join(', ') || 'none'}`);
    return Object.fromEntries(Object.entries({ ...givenBy(node), ...patch }).filter(([, value]) => value !== null));
}

/** La salida desde la que se conecta: obligatoria si hay varias, y debe existir. */
function sourcePort(ctx: ToolContext, node: AppNode, port: string | undefined): string | null {
    const outputs = nodeOutputs(ctx.specs, node);
    // Un caso también se puede nombrar por su valor.
    const chosen = outputs.find((o) => o.id === (port ?? null)) ?? outputs.find((o) => port && o.label === port);
    if (chosen) return chosen.id;
    if (outputs.length === 1 && !outputs[0].id)
        throw new ToolError(`${node.data.name} has a single output: leave port out`);
    const options = outputs.map((o) => (o.id ? `${o.id} (${o.label})` : 'none (its normal output)')).join(', ');
    throw new ToolError(`${node.data.name} has several outputs: set port to one of ${options}`);
}

function connect(ctx: ToolContext, source: AppNode, target: AppNode, port: string | null) {
    if (source.id === target.id) throw new ToolError('A node cannot connect to itself');
    if (specOf(ctx, target.type).trigger)
        throw new ToolError(`${target.data.name} starts the flow: nothing can go before it`);
    const { edges, onConnect } = ctx.flow.getState();
    if (edges.some((e) => e.source === source.id && e.target === target.id && (e.sourceHandle ?? null) === port))
        return;
    if (reaches(edges, target.id, source.id)) {
        throw new ToolError(
            `${target.data.name} already runs before ${source.data.name}: connecting them would create a cycle`
        );
    }
    const { nodes } = ctx.flow.getState();
    const link = { source: source.id, target: target.id, sourceHandle: port };
    const mixed = mixedLoop([...edges, link], nodes, ctx.specs);
    if (mixed && !mixedLoop(edges, nodes, ctx.specs)) {
        const name = (id: string) => nodes.find((n) => n.id === id)?.data.name;
        throw new ToolError(
            `${name(mixed.node)} would be both inside and outside of ${name(mixed.repeat)}. Connect what runs after it from port "done"`
        );
    }
    onConnect({ ...link, targetHandle: null });
}

/** Un campo que cambia, con sus valores enteros. */
interface Change {
    key: string;
    field: string;
    before: unknown;
    after: unknown;
    /** El lenguaje en que se enseña si no cabe en una línea. */
    lang?: string;
    secret?: boolean;
}

interface Labelled {
    key: string;
    label: string;
    kind?: string;
    lang?: string | null;
    options?: NodeFieldChoice[];
}

/** Un valor con el nombre que tiene en el formulario: la opción, sí o no, y una línea por fila. */
function named(field: Labelled | undefined, value: unknown): unknown {
    if (typeof value === 'boolean') return value ? 'Sí' : 'No';
    const option = field?.options?.find((o) => o.value === value);
    if (option) return option.label;
    if (field?.kind !== 'keyValue' || !Array.isArray(value)) return value;
    return (value as KeyValueRow[]).map((r) => `${r.key}: ${r.value}${r.enabled === false ? ' (apagada)' : ''}`).join('\n');
}

function diffOf(
    fields: Labelled[],
    before: Record<string, unknown>,
    after: Record<string, unknown>
): Change[] {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys]
        .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
        .map((key) => {
            const field = fields.find((f) => f.key === key);
            const lang = field?.kind === 'code' ? String(after.language ?? 'shell') : field?.kind === 'json' ? 'json' : (field?.lang ?? undefined);
            const change = { key, field: field?.label || key, before: named(field, before[key]), after: named(field, after[key]) };
            return { ...change, ...(lang && { lang }), ...(field?.kind === 'secret' && { secret: true }) };
        });
}

const inLine = ({ key, field, before, after, secret }: Change): FieldDiff => {
    const line = (value: unknown) => shown(secret && value && !String(value).includes('{{') ? '••••' : value);
    return { key, field, before: line(before), after: line(after) };
};

const textOf = (value: unknown) => (typeof value === 'string' ? value : (JSON.stringify(value, null, 2) ?? ''));

/** Los cambios para quien tiene que aprobarlos: en una línea los cortos y enteros los que no caben. */
function changesOf(changes: Change[]): Pick<Approval, 'diff' | 'blocks'> {
    const long = (c: Change) => !c.secret && (textOf(c.after).length > 80 || textOf(c.after).includes('\n'));
    return {
        diff: changes.filter((c) => !long(c)).map(inLine),
        blocks: changes.filter(long).map((c) => ({
            title: c.field,
            lang: c.lang ?? (typeof c.after === 'string' ? 'text' : 'json'),
            text: textOf(c.after),
        })),
    };
}
