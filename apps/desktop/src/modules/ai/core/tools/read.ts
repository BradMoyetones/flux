import { z } from 'zod';
import { brief, connectionView, findNode, nodeView } from './shared';
import { defineTool, type ToolContext } from './types';

export const getFlow = defineTool({
    name: 'get_flow',
    doing: 'Leyendo el flujo',
    description:
        'Returns the open flow as it is now, unsaved changes included: name, the inputs it asks for, its nodes (name, type, config and the status of their last test) and its connections. Call it before changing the flow and whenever you need to know its state.',
    input: z.object({}),
    title: () => 'Leer el flujo',
    run: (_, ctx) => {
        const { workflowName, description, inputs, nodes, edges } = ctx.flow.getState();
        return {
            content: {
                name: workflowName,
                description,
                ...(inputs.length > 0 && { inputs }),
                nodes: nodes.map((node) => nodeView(node, ctx.specs.find((s) => s.type === node.type))),
                connections: edges.map((edge) => connectionView(edge, nodes)),
            },
        };
    },
});

export const listVariables = defineTool({
    name: 'list_variables',
    doing: 'Mirando las variables',
    description:
        'Returns the global variables that can be used as {{vars.NAME}}. For secret ones it gives only the name. Use it before putting a key, token or password in a node.',
    input: z.object({}),
    title: () => 'Ver las variables',
    run: async (_, ctx) => ({
        content: (await ctx.variables()).map((v) => ({ name: v.key, secret: v.secret, ...(!v.secret && { value: v.value }) })),
    }),
});

export const getNodeResult = defineTool({
    name: 'get_node_result',
    doing: 'Mirando un resultado',
    description:
        'Returns what a node received and returned the last time it ran or was tested, and its error if it failed. Use it to learn the data a node leaves before using it in another with {{name.path}}.',
    input: z.object({ node: z.string().describe('Node name') }),
    title: ({ node }) => `Ver el resultado de ${node}`,
    run: ({ node }, ctx) => ({ content: resultOf(ctx, node) }),
});

export function resultOf(ctx: ToolContext, ref: string) {
    const { data } = findNode(ctx, ref);
    if (!data.status) return { status: 'not run', hint: 'Test it with run_node to see what it returns' };
    return {
        status: data.status,
        ...(data.ms !== undefined && { ms: data.ms }),
        input: brief(data.input, 1500),
        output: brief(data.output),
        ...(data.error && { error: data.error }),
    };
}
