import { z } from 'zod';
import { api } from '@flux/api';
import { reaches } from '@/modules/flows/core/connections';
import type { AppNode } from '@/modules/flows/core/flow-document';
import { givenBy, toInputKey } from '@/modules/flows/core/inputs';
import { arrangeNodes } from '@/modules/flows/core/layout';
import { mixedLoop } from '@/modules/flows/core/loops';
import { configureNode, nodeOutputs } from '@/modules/flows/core/outputs';
import { nodeNameError } from '@/modules/flows/core/node-names';
import { isAutomatic, leadWith, SCHEDULE } from '@/modules/flows/core/triggers';
import { newConfig, nodeLabel } from '@/modules/flows/plugins/specs';
import { errorMessage } from '@/shared/utils/error-message';
import { applyConfig } from './config';
import { findNode, markNode, shown, specOf } from './shared';
import { defineTool, ToolError, type FieldDiff, type ToolContext } from './types';
import { withWorkflow } from './workflows';

const edit = () => 'edit' as const;

const configInput = z
    .record(z.string(), z.unknown())
    .describe('Config fields, with the keys and values its node type accepts. null resets a field to its default.');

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
    }),
    approval: edit,
    title: ({ label, type }) => `Añadir ${label ?? nodeLabel(type)}`,
    run: async ({ type, label, config, after, port }, ctx) => {
        const spec = specOf(ctx, type);
        const change = applyConfig(spec.fields, newConfig(spec), config ?? {});
        if (change.problems.length) throw new ToolError(change.problems.join('\n'));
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
        });
        if (previous) connect(ctx, previous, findNode(ctx, id), handle);
        const connected = spec.trigger ? leadWith(ctx.flow, ctx.specs, id, true).map((n) => n.data.name) : [];
        if (!spec.trigger) arrangeNodes(ctx.flow, [id], ctx.specs);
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
        'Changes a node: its title, its name (also in the expressions that use it), config fields or its common settings (retries, what to do on failure). Only the fields you pass change.',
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
    }),
    approval: edit,
    title: ({ node }) => `Cambiar ${node}`,
    run: async ({ node: ref, label, name, config, settings, inputs }, ctx) => {
        const node = findNode(ctx, ref);
        const spec = specOf(ctx, node.type);
        const fields = applyConfig(spec.fields, node.data.config, config ?? {});
        const common = applyConfig(spec.settings, node.data.settings ?? {}, settings ?? {});
        const given = withInputs(ctx, node, inputs);
        const renamed = name !== undefined && name !== node.data.name;
        const problems = [
            ...fields.problems,
            ...common.problems,
            ...(renamed ? [nodeNameError(name, node.id, ctx.flow.getState().nodes)].filter((e) => e !== undefined) : []),
        ];
        if (problems.length) throw new ToolError(problems.join('\n'));
        const next = config ? await nextRun(spec.type, fields.config) : {};
        const ready = config ? await withWorkflow(ctx, spec, fields.config) : fields.config;

        const diff: FieldDiff[] = [
            ...(renamed ? [{ key: 'name', field: 'Nombre', before: node.data.name, after: name }] : []),
            ...(label !== undefined && label !== node.data.label ? [{ key: 'label', field: 'Título', before: node.data.label, after: label }] : []),
            ...diffOf(spec.fields, node.data.config, ready),
            ...diffOf(spec.settings, node.data.settings ?? {}, common.config),
            ...(given ? diffOf([], givenBy(node), given) : []),
        ];
        configureNode(ctx.flow, ctx.specs, node.id, {
            ...(label !== undefined && { label }),
            config: ready,
            settings: given ? { ...common.config, inputs: given } : common.config,
        });
        // Al final: también cambia las expresiones que lo usan, las de este nodo incluidas.
        if (renamed) ctx.flow.getState().renameNode(node.id, name);
        markNode(ctx, node.id, 'changed');
        ctx.reveal(node.id, 'config');
        return { content: { changed: diff.map((d) => d.key), notes: [...fields.notes, ...common.notes], ...next }, diff };
    },
});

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
    description: "Changes the flow's name, its description or the inputs it asks for when it starts.",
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
    }),
    approval: edit,
    title: () => 'Cambiar el flujo',
    run: ({ name, description, inputs }, ctx) => {
        const { setWorkflowName, setDescription, setInputs } = ctx.flow.getState();
        const keys = inputs?.map((i) => i.key) ?? [];
        const wrong = keys.find((key, i) => toInputKey(key) !== key || !key || keys.indexOf(key) !== i);
        if (wrong !== undefined)
            throw new ToolError(`"${wrong}" is not a valid input key: use lowercase letters, digits and _, without repeating`);
        if (inputs) setInputs(inputs.map((i) => ({ ...i, default: i.default ?? (i.type === 'toggle' ? false : '') })));
        if (name?.trim()) setWorkflowName(name.trim());
        if (description !== undefined) setDescription(description);
        return { content: 'Done' };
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

function diffOf(
    fields: { key: string; label: string }[],
    before: Record<string, unknown>,
    after: Record<string, unknown>
): FieldDiff[] {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys]
        .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
        .map((key) => ({
            key,
            field: fields.find((f) => f.key === key)?.label || key,
            before: shown(before[key]),
            after: shown(after[key]),
        }));
}
