import { z } from 'zod';
import { brief, connectionView, findNode, nodeView } from './shared';
import { defineTool, type ToolContext } from './types';

export const getFlow = defineTool({
    name: 'get_flow',
    description:
        'Devuelve el flujo abierto tal como está ahora, con los cambios sin guardar: nombre, cuándo se ejecuta, sus nodos (nombre, tipo, configuración y el estado de su última prueba) y sus conexiones. Llámala antes de cambiar el flujo y cada vez que necesites saber cómo está.',
    input: z.object({}),
    title: () => 'Leer el flujo',
    run: (_, ctx) => {
        const { workflowName, description, trigger, nodes, edges } = ctx.flow.getState();
        return {
            content: {
                name: workflowName,
                description,
                trigger,
                nodes: nodes.map((node) => nodeView(node, ctx.specs.find((s) => s.type === node.type))),
                connections: edges.map((edge) => connectionView(edge, nodes)),
            },
        };
    },
});

export const listVariables = defineTool({
    name: 'list_variables',
    description:
        'Devuelve los nombres de las variables globales que se pueden usar como {{vars.NOMBRE}}. De las secretas solo da el nombre. Úsala antes de poner una key, un token o una contraseña en un nodo.',
    input: z.object({}),
    title: () => 'Ver las variables',
    run: async (_, ctx) => ({
        content: (await ctx.variables()).map((v) => ({ name: v.key, secret: v.secret, ...(!v.secret && { value: v.value }) })),
    }),
});

export const getNodeResult = defineTool({
    name: 'get_node_result',
    description:
        'Devuelve lo que recibió y lo que devolvió un nodo la última vez que se ejecutó o se probó, y su error si falló. Úsala para saber qué datos deja un nodo antes de usarlos en otro con {{nombre.ruta}}.',
    input: z.object({ node: z.string().describe('Nombre del nodo') }),
    title: ({ node }) => `Ver el resultado de ${node}`,
    run: ({ node }, ctx) => ({ content: resultOf(ctx, node) }),
});

export function resultOf(ctx: ToolContext, ref: string) {
    const { data } = findNode(ctx, ref);
    if (!data.status) return { status: 'sin ejecutar', hint: 'Pruébalo con run_node para ver qué devuelve' };
    return {
        status: data.status,
        ...(data.ms !== undefined && { ms: data.ms }),
        input: brief(data.input, 1500),
        output: brief(data.output),
        ...(data.error && { error: data.error }),
    };
}
