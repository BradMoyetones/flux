import { z } from 'zod';
import { api, type Trigger } from '@flux/api';
import { nodeNameError } from '@/modules/flows/core/node-names';
import type { AppNode } from '@/modules/flows/core/use-flow-store';
import { defaultConfig } from '@/modules/flows/plugins/specs';
import { errorMessage } from '@/shared/utils/error-message';
import { applyConfig } from './config';
import { findNode, markNode, shown, specOf } from './shared';
import { defineTool, ToolError, type FieldDiff, type ToolContext } from './types';

const edit = () => 'edit' as const;

const configInput = z
    .record(z.string(), z.unknown())
    .describe('Campos de la configuración, con las claves y valores que admite su tipo. null devuelve un campo a su valor inicial.');

export const addNode = defineTool({
    name: 'add_node',
    description:
        'Añade un nodo al flujo. Con `after` lo coloca detrás de ese nodo y los conecta. Devuelve su nombre, que es el que se usa en las expresiones {{nombre.ruta}}, y avisa de lo que le falta.',
    input: z.object({
        type: z.string().describe('Tipo de nodo, de los que hay en el catálogo'),
        label: z.string().optional().describe('Título que se ve en el lienzo. Por defecto, el del tipo'),
        config: configInput.optional(),
        after: z.string().optional().describe('Nombre del nodo tras el que va'),
        port: z.string().optional().describe('Si `after` tiene varias salidas, de cuál sale (por ejemplo yes o no)'),
    }),
    approval: edit,
    title: ({ label, type }) => `Añadir ${label ?? type}`,
    run: ({ type, label, config, after, port }, ctx) => {
        const spec = specOf(ctx, type);
        const change = applyConfig(spec.fields, defaultConfig(spec), config ?? {});
        if (change.problems.length) throw new ToolError(change.problems.join('\n'));
        const previous = after ? findNode(ctx, after) : undefined;
        const handle = previous ? sourcePort(ctx, previous, port) : null;

        const id = ctx.flow.getState().addNode({
            type,
            label: label ?? spec.label,
            config: change.config,
            position: previous ? placeAfter(ctx, previous, handle) : undefined,
        });
        if (previous) connect(ctx, previous, findNode(ctx, id), handle);
        markNode(ctx, id, 'new');
        ctx.reveal(id, 'config');
        return { content: { name: findNode(ctx, id).data.name, notes: change.notes } };
    },
});

export const updateNode = defineTool({
    name: 'update_node',
    description:
        'Cambia un nodo: su título, su nombre (también en las expresiones que lo usan), campos de su configuración o sus ajustes comunes (reintentos, qué hacer si falla). Solo cambia los campos que indiques.',
    input: z.object({
        node: z.string().describe('Nombre del nodo'),
        label: z.string().optional(),
        name: z.string().optional().describe('Nombre nuevo: letras, números y _'),
        config: configInput.optional(),
        settings: configInput.optional().describe('Ajustes comunes a todos los nodos'),
    }),
    approval: edit,
    title: ({ node }) => `Cambiar ${node}`,
    run: ({ node: ref, label, name, config, settings }, ctx) => {
        const node = findNode(ctx, ref);
        const spec = specOf(ctx, node.type);
        const fields = applyConfig(spec.fields, node.data.config, config ?? {});
        const common = applyConfig(spec.settings, node.data.settings ?? {}, settings ?? {});
        const renamed = name !== undefined && name !== node.data.name;
        const problems = [
            ...fields.problems,
            ...common.problems,
            ...(renamed ? [nodeNameError(name, node.id, ctx.flow.getState().nodes)].filter((e) => e !== undefined) : []),
        ];
        if (problems.length) throw new ToolError(problems.join('\n'));

        const diff: FieldDiff[] = [
            ...(renamed ? [{ field: 'Nombre', before: node.data.name, after: name }] : []),
            ...(label !== undefined && label !== node.data.label ? [{ field: 'Título', before: node.data.label, after: label }] : []),
            ...diffOf(spec.fields, node.data.config, fields.config),
            ...diffOf(spec.settings, node.data.settings ?? {}, common.config),
        ];
        ctx.flow.getState().updateNode(node.id, {
            ...(label !== undefined && { label }),
            config: fields.config,
            settings: common.config,
        });
        // Al final: también cambia las expresiones que lo usan, las de este nodo incluidas.
        if (renamed) ctx.flow.getState().renameNode(node.id, name);
        markNode(ctx, node.id, 'changed');
        ctx.reveal(node.id, 'config');
        return { content: { changed: diff.map((d) => d.field), notes: [...fields.notes, ...common.notes] }, diff };
    },
});

export const removeNode = defineTool({
    name: 'remove_node',
    description: 'Quita un nodo del flujo, con sus conexiones. Avisa de los nodos que usaban sus datos.',
    input: z.object({ node: z.string().describe('Nombre del nodo') }),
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
    description: 'Conecta la salida de un nodo con la entrada de otro: el segundo se ejecuta después y puede usar sus datos.',
    input: z.object({
        from: z.string().describe('Nombre del nodo de origen'),
        to: z.string().describe('Nombre del nodo de destino'),
        port: z.string().optional().describe('Si el origen tiene varias salidas, de cuál sale (por ejemplo yes o no)'),
    }),
    approval: edit,
    title: ({ from, to }) => `Conectar ${from} → ${to}`,
    run: ({ from, to, port }, ctx) => {
        const source = findNode(ctx, from);
        connect(ctx, source, findNode(ctx, to), sourcePort(ctx, source, port));
        return { content: 'Conectados' };
    },
});

export const disconnectNodes = defineTool({
    name: 'disconnect',
    description: 'Quita la conexión entre dos nodos.',
    input: z.object({ from: z.string(), to: z.string() }),
    approval: edit,
    title: ({ from, to }) => `Desconectar ${from} → ${to}`,
    run: ({ from, to }, ctx) => {
        const [source, target] = [findNode(ctx, from), findNode(ctx, to)];
        const { edges, setEdges } = ctx.flow.getState();
        const kept = edges.filter((e) => !(e.source === source.id && e.target === target.id));
        if (kept.length === edges.length) throw new ToolError(`${from} y ${to} no estaban conectados`);
        setEdges(kept);
        return { content: 'Desconectados' };
    },
});

export const setTrigger = defineTool({
    name: 'set_trigger',
    description:
        'Elige cuándo se ejecuta el flujo: a mano (manual) o programado con una expresión cron de 5 campos, en la zona horaria IANA que se indique. Devuelve la próxima ejecución.',
    input: z.object({
        type: z.enum(['manual', 'cron']),
        expression: z.string().optional().describe('Cron de 5 campos, por ejemplo "0 9 * * 1-5"'),
        timezone: z.string().optional().describe('Zona horaria IANA, por ejemplo "America/Bogota"'),
    }),
    approval: edit,
    title: ({ type, expression }) => (type === 'cron' ? `Programar ${expression ?? ''}` : 'Ejecutar a mano'),
    run: async ({ type, expression, timezone }, ctx) => {
        const current = ctx.flow.getState().trigger;
        let trigger: Trigger = { type: 'manual' };
        if (type === 'cron') {
            if (!expression) throw new ToolError('Falta `expression`, el cron de 5 campos');
            trigger = { ...(current.type === 'cron' && current), type: 'cron', expression, ...(timezone && { timezone }) };
        }
        const next = await api.scheduler.nextRun(trigger).catch((e) => {
            throw new ToolError(errorMessage(e));
        });
        ctx.flow.getState().setTrigger(trigger);
        return { content: { trigger, nextRun: next } };
    },
});

export const updateFlow = defineTool({
    name: 'update_flow',
    description: 'Cambia el nombre o la descripción del flujo.',
    input: z.object({ name: z.string().optional(), description: z.string().optional() }),
    approval: edit,
    title: () => 'Cambiar el flujo',
    run: ({ name, description }, ctx) => {
        const { setWorkflowName, setDescription } = ctx.flow.getState();
        if (name?.trim()) setWorkflowName(name.trim());
        if (description !== undefined) setDescription(description);
        return { content: 'Hecho' };
    },
});

/** La salida desde la que se conecta: obligatoria si hay varias, y debe existir. */
function sourcePort(ctx: ToolContext, node: AppNode, port: string | undefined): string | null {
    const { outputs } = specOf(ctx, node.type);
    if (!outputs.length) {
        if (port) throw new ToolError(`${node.data.name} tiene una sola salida: no indiques port`);
        return null;
    }
    if (port && outputs.some((o) => o.id === port)) return port;
    const options = outputs.map((o) => `${o.id} (${o.label})`).join(', ');
    throw new ToolError(`${node.data.name} tiene varias salidas: indica port, una de ${options}`);
}

function connect(ctx: ToolContext, source: AppNode, target: AppNode, port: string | null) {
    if (source.id === target.id) throw new ToolError('Un nodo no se puede conectar consigo mismo');
    const { edges, onConnect } = ctx.flow.getState();
    if (edges.some((e) => e.source === source.id && e.target === target.id && (e.sourceHandle ?? null) === port)) return;
    if (reaches(edges, target.id, source.id)) {
        throw new ToolError(`${target.data.name} ya va antes de ${source.data.name}: conectarlos crearía un ciclo`);
    }
    onConnect({ source: source.id, target: target.id, sourceHandle: port, targetHandle: null });
}

function reaches(edges: { source: string; target: string }[], from: string, to: string): boolean {
    const seen = new Set<string>();
    const pending = [from];
    while (pending.length) {
        const id = pending.pop()!;
        if (id === to) return true;
        if (seen.has(id)) continue;
        seen.add(id);
        pending.push(...edges.filter((e) => e.source === id).map((e) => e.target));
    }
    return false;
}

/** A la derecha del anterior; cada salida en su fila, sin tapar a otro nodo. */
function placeAfter(ctx: ToolContext, previous: AppNode, port: string | null) {
    const { nodes } = ctx.flow.getState();
    const row = Math.max(0, specOf(ctx, previous.type).outputs.findIndex((o) => o.id === port));
    const position = { x: previous.position.x + 272, y: previous.position.y + row * 140 };
    while (nodes.some((n) => Math.abs(n.position.x - position.x) < 224 && Math.abs(n.position.y - position.y) < 110)) {
        position.y += 140;
    }
    return position;
}

function diffOf(fields: { key: string; label: string }[], before: Record<string, unknown>, after: Record<string, unknown>): FieldDiff[] {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    return [...keys]
        .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
        .map((key) => ({
            field: fields.find((f) => f.key === key)?.label || key,
            before: shown(before[key]),
            after: shown(after[key]),
        }));
}
