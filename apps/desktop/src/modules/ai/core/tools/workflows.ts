import { z } from 'zod';
import type { KeyValueRow, NodeSpec } from '@flux/api';
import { defineTool, ToolError, type ToolContext } from './types';

type Config = Record<string, unknown>;

/** Los flujos que se pueden ejecutar desde el que está abierto. */
async function others(ctx: ToolContext) {
    const own = ctx.flow.getState().workflowId;
    return (await ctx.workflows()).filter((w) => w.id !== own);
}

export const listWorkflows = defineTool({
    name: 'list_workflows',
    doing: 'Mirando los otros flujos',
    description:
        'Returns the other flows of the person, as they are saved: id, name and the inputs each one asks for. Use it before adding a node that runs another flow.',
    input: z.object({}),
    title: () => 'Ver los otros flujos',
    run: async (_, ctx) => ({ content: (await others(ctx)).map(({ id, name, inputs }) => ({ id, name, inputs })) }),
});

/** Comprueba el flujo que elige la configuración de un nodo, dicho por su id o por su nombre, y los datos que le da. */
export async function withWorkflow(ctx: ToolContext, spec: NodeSpec, config: Config): Promise<Config> {
    const field = spec.fields.find((f) => f.kind === 'workflowInputs');
    const ref = field && config[field.workflow];
    if (!ref) return config;

    const choices = await others(ctx);
    const chosen = choices.find((w) => w.id === ref) ?? choices.find((w) => w.name === ref);
    if (!chosen) {
        throw new ToolError(
            `There is no other flow "${ref}". The flows are: ${choices.map((w) => w.name).join(', ') || 'none'}`
        );
    }
    const keys = chosen.inputs.map((i) => i.key);
    const unknown = ((config[field.key] ?? []) as KeyValueRow[]).find((row) => !keys.includes(row.key));
    if (unknown)
        throw new ToolError(
            `"${chosen.name}" has no input "${unknown.key}". Its inputs are: ${keys.join(', ') || 'none'}`
        );
    return { ...config, [field.workflow]: chosen.id, workflowName: chosen.name };
}
