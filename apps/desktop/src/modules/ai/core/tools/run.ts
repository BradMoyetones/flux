import { z } from 'zod';
import { resultOf } from './read';
import { findNode, specOf } from './shared';
import { defineTool, type ToolContext } from './types';

/** Lo que tarda como mucho en llegar el estado final después de terminar la prueba. */
const EVENT_GRACE_MS = 3000;

export const runNode = defineTool({
    name: 'run_node',
    doing: 'Preparando la prueba',
    description:
        'Tests a node with the data left by the nodes before it and returns what it received and returned, or its error. If an earlier node has no result, test that one first. Nodes that act outside Flux (calling a website, sending a message) really do it.',
    input: z.object({ node: z.string().describe('Node name') }),
    approval: ({ node }, ctx) => (specOf(ctx, findNode(ctx, node).type).external ? 'run' : undefined),
    title: ({ node }) => `Probar ${node}`,
    run: async ({ node: ref }, ctx) => {
        const node = findNode(ctx, ref);
        ctx.reveal(node.id, 'result');
        await ctx.flow.getState().testNode(node.id);
        await settled(ctx, node.id);
        return { content: resultOf(ctx, node.id) };
    },
});

/** El estado llega por un evento aparte: puede llegar justo después de que termine la prueba. */
function settled(ctx: ToolContext, id: string): Promise<void> {
    const done = () => ctx.flow.getState().nodes.find((n) => n.id === id)?.data.status !== 'running';
    if (done()) return Promise.resolve();
    return new Promise((resolve) => {
        const finish = () => {
            unsubscribe();
            clearTimeout(timer);
            resolve();
        };
        const unsubscribe = ctx.flow.subscribe(() => done() && finish());
        const timer = setTimeout(finish, EVENT_GRACE_MS);
    });
}
