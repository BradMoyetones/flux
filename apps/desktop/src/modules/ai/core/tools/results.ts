import { z } from 'zod';
import { api, type NodeRunRecord } from '@flux/api';
import { completed, isCut } from '@/modules/flows/core/whole';
import { navigate } from '@/modules/flows/plugins/expression/scope';
import { errorMessage } from '@/shared/utils/error-message';
import { brief, findNode } from './shared';
import { defineTool, ToolError, type ToolContext } from './types';

/** Lo que se lee de una vez cuando se pide un trozo concreto. */
const PAGE = 8000;
const MATCHES = 12;
/** Lo que se enseña a cada lado de lo encontrado. */
const AROUND = 160;

export interface Slice {
    path?: string;
    search?: string;
    offset?: number;
}

/** Un trozo de un resultado: lo que hay en `path` y, de eso, lo que coincide con `search` o lo que sigue a `offset`. */
export function slice(value: unknown, { path, search, offset }: Slice, max = 4000): unknown {
    let found = value;
    if (path) {
        try {
            found = navigate('result', value, path);
        } catch (error) {
            throw new ToolError(errorMessage(error));
        }
    }
    if (search) return matches(asText(found), search);
    if (offset === undefined) return brief(found, path ? PAGE : max);
    const text = asText(found);
    const end = Math.min(text.length, offset + PAGE);
    return { text: text.slice(offset, end), length: text.length, ...(end < text.length && { nextOffset: end }) };
}

const asText = (value: unknown) => (typeof value === 'string' ? value : (JSON.stringify(value, null, 1) ?? ''));

function matches(text: string, search: string) {
    const [where, what] = [text.toLowerCase(), search.toLowerCase()];
    const found: { offset: number; text: string }[] = [];
    let total = 0;
    for (let at = where.indexOf(what); at >= 0; at = where.indexOf(what, at + what.length)) {
        total++;
        const last = found.at(-1);
        // Lo que ya se ve alrededor de la anterior no se repite.
        if (found.length < MATCHES && (!last || at > last.offset + what.length + AROUND))
            found.push({ offset: at, text: text.slice(Math.max(0, at - AROUND), at + what.length + AROUND) });
    }
    return { matches: total, found };
}

export const getNodeResult = defineTool({
    name: 'get_node_result',
    doing: 'Mirando un resultado',
    description:
        'Returns what a node received and returned, and its error if it failed: the last time it ran or was tested or, with `run`, in that past run. Use it to learn the data a node leaves before using it in another with {{name.path}}. Long results come cut: read the rest with `path` (one value inside), `search` (where a text appears) or `offset` (page by page).',
    input: z.object({
        node: z.string().describe('Node name'),
        part: z
            .enum(['input', 'output'])
            .optional()
            .describe('Only one of them. path, search and offset look at the output unless you say input'),
        path: z.string().optional().describe('Path inside it, like data.items.0.price'),
        search: z.string().optional().describe('Text to look for, ignoring case'),
        offset: z.number().int().min(0).optional().describe('Character to read from. Use the nextOffset it returned'),
        run: z.string().optional().describe('Id of a past run, from list_runs'),
        round: z
            .string()
            .optional()
            .describe(
                'With run, for a node inside a repetition: its round from 1, like 3, or 2.1 if one repetition is inside another'
            ),
    }),
    title: ({ node, search }) =>
        search ? `Buscar «${search}» en el resultado de ${node}` : `Ver el resultado de ${node}`,
    run: async ({ node, part, run, round, ...where }, ctx) => {
        const data = run ? await resultInRun(ctx, run, node, round) : await lastResult(ctx, node);
        const sliced = where.path || where.search || where.offset !== undefined;
        if (!sliced && !part) return { content: summary(data) };
        const { input, output, ...rest } = data;
        return { content: { ...rest, [part ?? 'output']: slice(part === 'input' ? input : output, where, PAGE) } };
    },
});

interface NodeResult {
    status?: string;
    ms?: number;
    input?: unknown;
    output?: unknown;
    error?: string | null;
    rounds?: unknown;
}

async function lastResult(ctx: ToolContext, ref: string): Promise<NodeResult> {
    const { id, data } = findNode(ctx, ref);
    const { status, ms, input, output, error } = data;
    return whole(ctx, id, { status, ms, input, output, error });
}

/** Con lo que llegó recortado, entero si aún se conserva. */
async function whole<T extends NodeResult>(
    ctx: ToolContext,
    id: string,
    data: T,
    run?: { id: string; round?: number[] }
) {
    if (!isCut(data.input) && !isCut(data.output)) return data;
    return completed(data, await api.runs.whole(ctx.flow.getState().workflowId, id, run));
}

/** Lo que hizo un nodo, recortado para entenderlo de un vistazo. */
function summary({ status, ms, input, output, error, rounds }: NodeResult) {
    if (!status) return { status: 'not run', hint: 'Test it with run_node to see what it returns' };
    return {
        status,
        ...(ms !== undefined && { ms }),
        input: brief(input, 1500),
        output: brief(output),
        ...(error && { error }),
        ...(rounds !== undefined && { rounds }),
    };
}

export const resultOf = async (ctx: ToolContext, ref: string) => summary(await lastResult(ctx, ref));

async function resultInRun(ctx: ToolContext, run: string, ref: string, round?: string): Promise<NodeResult> {
    const detail = await runDetail(run);
    const own = ctx.flow.getState().nodes.find((n) => n.data.name === ref)?.id;
    const node = detail.nodes.find((n) => n.nodeId === (own ?? ref)) ?? detail.nodes.find((n) => n.label === ref);
    if (!node)
        throw new ToolError(
            `That run has no node "${ref}". It has: ${detail.nodes.map((n) => n.label || n.nodeId).join(', ')}`
        );
    const rounds = await api.runs.rounds(run, node.nodeId);
    const name = (r: number[]) => r.map((i) => i + 1).join('.');
    if (!round) {
        const failed = rounds.filter((r) => r.status === 'error').map((r) => name(r.round));
        return {
            ...(await whole(ctx, node.nodeId, node, { id: run })),
            ms: took(node),
            ...(rounds.length && { rounds: { kept: rounds.length, ...(failed.length && { failed }) } }),
        };
    }
    const chosen = rounds.find((r) => name(r.round) === round);
    if (!chosen)
        throw new ToolError(
            `There is no round ${round} kept. ${rounds.length ? `The first is ${name(rounds[0].round)} and the last ${name(rounds.at(-1)!.round)}` : 'This node did not repeat'}`
        );
    const { input, output } = await whole(ctx, node.nodeId, chosen, { id: run, round: chosen.round });
    return { ...chosen, input, output, ms: took(chosen), rounds: undefined };
}

const took = ({ startedAt, finishedAt }: Pick<NodeRunRecord, 'startedAt' | 'finishedAt'>) =>
    startedAt && finishedAt ? Date.parse(finishedAt) - Date.parse(startedAt) : undefined;

async function runDetail(run: string) {
    const detail = await api.runs.get(run);
    if (!detail) throw new ToolError(`There is no run "${run}". See them with list_runs`);
    return detail;
}

/** Una ejecución entera: cómo acabó cada nodo y, por encima, qué devolvió. */
export async function runView(ctx: ToolContext, run: string) {
    const { id, status, trigger, startedAt, finishedAt, error, workflowName, nodes } = await runDetail(run);
    const names = new Map(ctx.flow.getState().nodes.map((n) => [n.id, n.data.name]));
    return {
        run: id,
        flow: workflowName,
        status,
        trigger,
        startedAt,
        ms: took({ startedAt, finishedAt }),
        ...(error && { error }),
        nodes: nodes.map((n) => ({
            node: names.get(n.nodeId) ?? n.label,
            status: n.status,
            ms: took(n),
            ...(n.error && { error: n.error }),
            ...(n.output != null && { output: brief(n.output, 600) }),
        })),
    };
}

export const listRuns = defineTool({
    name: 'list_runs',
    doing: 'Mirando el historial',
    description:
        'Returns the past runs of the open flow, the most recent first: id, how they started, how they ended and why they failed. With `all`, the ones of every flow.',
    input: z.object({
        limit: z.number().int().min(1).max(100).optional().describe('10 by default'),
        all: z.boolean().optional(),
    }),
    title: () => 'Ver el historial de ejecuciones',
    run: async ({ limit = 10, all }, ctx) => ({
        content: (await api.runs.list(all ? undefined : ctx.flow.getState().workflowId, limit)).map(
            ({ id, workflowName, trigger, status, startedAt, finishedAt, error }) => ({
                run: id,
                ...(all && { flow: workflowName }),
                trigger,
                status,
                startedAt,
                ms: took({ startedAt, finishedAt }),
                ...(error && { error }),
            })
        ),
    }),
});

export const getRun = defineTool({
    name: 'get_run',
    doing: 'Mirando una ejecución',
    description:
        'Returns a past run node by node: how each ended, how long it took, its error and the beginning of what it returned. For the whole data of one node, use get_node_result with `run`.',
    input: z.object({ run: z.string().describe('Its id, from list_runs') }),
    title: () => 'Ver una ejecución',
    run: async ({ run }, ctx) => ({ content: await runView(ctx, run) }),
});

export const readConsole = defineTool({
    name: 'read_console',
    doing: 'Leyendo la consola',
    description:
        'Returns the last lines of the console of Flux, where the engine says what it does and what fails. Use it when a result does not explain a failure.',
    input: z.object({
        lines: z.number().int().min(1).max(300).optional().describe('60 by default'),
        search: z.string().optional().describe('Only the lines with this text'),
    }),
    title: ({ search }) => (search ? `Buscar «${search}» en la consola` : 'Leer la consola'),
    run: async ({ lines = 60, search = '' }) => {
        const history = await api.window.getTerminalHistory();
        const chosen = history.filter((l) => l.message.toLowerCase().includes(search.toLowerCase())).slice(-lines);
        return { content: chosen.map((l) => `${l.at} ${l.level} ${l.message}`).join('\n') || 'Nothing' };
    },
});
