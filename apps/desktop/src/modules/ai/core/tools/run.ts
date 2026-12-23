import { z } from 'zod';
import { api, type CodeNodeType } from '@flux/api';
import { reaches } from '@/modules/flows/core/connections';
import type { AppNode } from '@/modules/flows/core/flow-document';
import { inputProblem, inputValue, givenBy } from '@/modules/flows/core/inputs';
import { startOf } from '@/modules/flows/core/triggers';
import { resultOf, runView } from './results';
import { findNode, specOf } from './shared';
import { defineTool, ToolError, type Approval, type ToolContext } from './types';

/** Lo que tarda como mucho en llegar el estado final después de terminar la prueba. */
const EVENT_GRACE_MS = 3000;

export const runNode = defineTool({
    name: 'run_node',
    doing: 'Preparando la prueba',
    description:
        'Tests a node with the data left by the nodes before it and returns what it received and returned, or its error. If an earlier node has no result, test that one first. Nodes that act outside Flux (calling a website, sending a message) really do it.',
    input: z.object({ node: z.string().describe('Node name') }),
    approval: ({ node }, ctx) => runApproval(ctx, [findNode(ctx, node)]),
    title: ({ node }) => `Probar ${node}`,
    run: async ({ node: ref }, ctx) => {
        const node = findNode(ctx, ref);
        ctx.reveal(node.id, 'result');
        const problem = await ctx.flow.getState().testNode(node.id);
        if (problem) throw new ToolError(problem);
        const settled = () => ctx.flow.getState().nodes.find((n) => n.id === node.id)?.data.status !== 'running';
        // El estado llega por un evento aparte: puede llegar justo después de que termine la prueba.
        await until(ctx, settled, EVENT_GRACE_MS);
        return { content: await resultOf(ctx, node.id) };
    },
});

export const runFlow = defineTool({
    name: 'run_flow',
    doing: 'Preparando la ejecución',
    description:
        'Runs the whole flow as it is on the canvas, unsaved changes included, waits for it to end and returns what happened in each node. It really does everything its nodes do.',
    input: z.object({
        from: z.string().optional().describe('Name of the trigger node to start from, if there are several'),
        inputs: z
            .record(z.string(), z.unknown())
            .optional()
            .describe('Values for the inputs of the flow, by key. The rest go with their default'),
        wait: z
            .number()
            .int()
            .min(1)
            .max(1800)
            .optional()
            .describe(
                'Seconds to wait for the end, 300 by default. After that it keeps running and you can see it with get_run'
            ),
    }),
    approval: ({ from }, ctx) => {
        const { nodes, edges } = ctx.flow.getState();
        const start = startFrom(ctx, from);
        return runApproval(ctx, start ? nodes.filter((n) => reaches(edges, start.id, n.id)) : nodes);
    },
    title: ({ from }) => (from ? `Ejecutar el flujo desde ${from}` : 'Ejecutar el flujo'),
    run: async ({ from, inputs = {}, wait = 300 }, ctx) => {
        const { nodes, inputs: asked, isExecuting, runId: before, executeWorkflow } = ctx.flow.getState();
        if (!nodes.length) throw new ToolError('The flow has no nodes');
        if (isExecuting)
            throw new ToolError('The flow is already running: wait for it to end or stop it with stop_run');
        const start = startFrom(ctx, from);
        const unknown = Object.keys(inputs).find((key) => !asked.some((i) => i.key === key));
        if (unknown)
            throw new ToolError(
                `The flow has no input "${unknown}". Its inputs are: ${asked.map((i) => i.key).join(', ') || 'none'}`
            );
        const given = { ...givenBy(start), ...inputs };
        const wrong = asked.find((i) => inputProblem(i, inputValue(i, given)));
        if (wrong) throw new ToolError(`The input "${wrong.key}" needs a number`);

        ctx.show({ what: 'runs' });
        const problem = await executeWorkflow(start?.id, inputs);
        if (problem) throw new ToolError(problem);
        const ended = await until(ctx, () => !ctx.flow.getState().isExecuting, wait * 1000);
        const { runId } = ctx.flow.getState();
        if (!runId || runId === before)
            return { content: { status: ended ? 'ended' : 'running', hint: 'See it with list_runs' } };
        return {
            content: ended
                ? await runView(ctx, runId)
                : {
                      run: runId,
                      status: 'running',
                      hint: `It is still running after ${wait} s. See it with get_run or stop it with stop_run`,
                  },
        };
    },
});

export const stopRun = defineTool({
    name: 'stop_run',
    doing: 'Deteniendo el flujo',
    description: 'Stops the flow if it is running.',
    input: z.object({}),
    approval: () => ({ kind: 'run', detail: 'Lo que ya hizo no se deshace.' }),
    title: () => 'Detener el flujo',
    run: async (_, ctx) => {
        const { isExecuting, stopWorkflow } = ctx.flow.getState();
        if (!isExecuting) throw new ToolError('The flow is not running');
        await stopWorkflow();
        return { content: 'Stopped' };
    },
});

/** El disparador por el que empieza, como al pulsar «Ejecutar». */
function startFrom(ctx: ToolContext, from: string | undefined): AppNode | undefined {
    if (!from) return startOf(ctx.flow.getState().nodes, ctx.specs);
    const node = findNode(ctx, from);
    if (specOf(ctx, node.type).trigger) return node;
    throw new ToolError(`${from} does not start the flow: leave \`from\` out, or test only that node with run_node`);
}

const CODE: Record<CodeNodeType, (config: Record<string, unknown>) => { lang: string; text: string }> = {
    script: ({ language, code }) => ({ lang: String(language || 'python'), text: String(code ?? '') }),
    program: ({ command, folder }) => ({ lang: 'shell', text: `${folder ? `# en ${folder}\n` : ''}${command ?? ''}` }),
};

/** Qué permiso hace falta para ejecutar esos nodos: el código que aún no se ha permitido se enseña entero. */
async function runApproval(ctx: ToolContext, nodes: AppNode[]): Promise<Approval> {
    const code = nodes.flatMap(({ type, data }) =>
        type === 'script' || type === 'program'
            ? [{ type: type as CodeNodeType, name: data.name, config: structuredClone(data.config) }]
            : []
    );
    const allowed = await Promise.all(code.map((c) => api.scripts.allowed(c.type, c.config)));
    const blocked = code.filter((_, i) => !allowed[i]);
    const external = nodes.filter((n) => specOf(ctx, n.type).external);
    const outside = (list: AppNode[]) => `Actúan fuera de Flux: ${list.map((n) => n.data.label).join(', ')}.`;
    if (blocked.length) {
        const others = external.filter((n) => !blocked.some((c) => c.name === n.data.name));
        return {
            kind: 'code',
            // Al permitir el código también se ejecuta el resto.
            ...(others.length > 0 && { detail: `Al permitirlo se ejecuta todo. ${outside(others)}` }),
            blocks: blocked.map(({ type, name, config }) => ({ title: name, ...CODE[type](config) })),
            grant: async () => void (await Promise.all(blocked.map((c) => api.scripts.allow(c.type, c.config)))),
        };
    }
    return external.length
        ? { kind: 'run', ...(nodes.length > 1 && { detail: outside(external) }) }
        : { kind: 'edit', detail: 'No sale de Flux: solo calcula su resultado.' };
}

/** Espera a que se cumpla. Devuelve si llegó a cumplirse antes del límite o de que la persona lo detuviera. */
function until(ctx: ToolContext, done: () => boolean, limit: number): Promise<boolean> {
    if (done()) return Promise.resolve(true);
    return new Promise((resolve) => {
        const finish = () => {
            unsubscribe();
            clearTimeout(timer);
            ctx.signal.removeEventListener('abort', finish);
            resolve(done());
        };
        const unsubscribe = ctx.flow.subscribe(() => done() && finish());
        const timer = setTimeout(finish, limit);
        ctx.signal.addEventListener('abort', finish);
    });
}
