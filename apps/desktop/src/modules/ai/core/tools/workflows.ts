import { z } from 'zod';
import { api, type KeyValueRow, type NodeSpec } from '@flux/api';
import { openFlowBehind, saveFlow } from '@/modules/flows/core/flow-actions';
import { openFlowStores } from '@/modules/flows/core/flow-store';
import { runsAlone } from '@/modules/flows/core/triggers';
import { useHomeStore } from '@/modules/home/stores/home-store';
import { defineTool, ToolError, type ToolContext } from './types';

type Config = Record<string, unknown>;

/** Todos los flujos, con el nombre de su pestaña si están abiertos: puede no haberse guardado aún. */
async function allFlows(ctx: ToolContext) {
    const open = new Map(openFlowStores().map((s) => [s.getState().workflowPath, s.getState().workflowName]));
    return (await ctx.workflows()).map((w) => ({ ...w, name: open.get(w.path) ?? w.name }));
}

/** Los flujos que se pueden ejecutar desde el que está abierto. */
async function others(ctx: ToolContext) {
    const own = ctx.flow.getState().workflowId;
    return (await allFlows(ctx)).filter((w) => w.id !== own);
}

/** Uno de los flujos, el que está abierto incluido, por su id o por su nombre. */
export async function findWorkflow(ctx: ToolContext, ref: string) {
    const all = await allFlows(ctx);
    const found = all.find((w) => w.id === ref) ?? all.find((w) => w.name === ref);
    if (found) return found;
    throw new ToolError(`There is no flow "${ref}". The flows are: ${all.map((w) => w.name).join(', ') || 'none'}`);
}

export const listWorkflows = defineTool({
    name: 'list_workflows',
    doing: 'Mirando los otros flujos',
    description:
        'Returns the name of the flow you are working on and the other flows of the person: id, name, the inputs each one asks for, how its last run ended and whether it runs by itself. Use it before adding a node that runs another flow, or before opening, reading or deleting one.',
    input: z.object({}),
    title: () => 'Ver los otros flujos',
    run: async (_, ctx) => {
        const [flows, index] = await Promise.all([others(ctx), api.workflows.scanWorkspaces()]);
        return {
            content: {
                workingOn: ctx.flow.getState().workflowName,
                others: flows.map(({ id, name, path, inputs }) => {
                    const known = index.find((w) => w.path === path);
                    return {
                        id,
                        name,
                        inputs,
                        ...(known?.lastStatus && { lastStatus: known.lastStatus, lastRun: known.lastRun }),
                        ...(known?.active && { active: true, nextRun: known.nextRun }),
                    };
                }),
            },
        };
    },
});

export const openFlow = defineTool({
    name: 'open_flow',
    doing: 'Abriendo otro flujo',
    description:
        'Switches you to another flow: from then on, and until the end of this reply, every tool that reads, changes, runs or saves works on it. It opens in its own tab, without taking the person there. Without `flow`, you go back to the flow of this chat.',
    input: z.object({ flow: z.string().optional().describe('Id or name, from list_workflows') }),
    title: ({ flow }) => (flow ? `Trabajar en el flujo ${flow}` : 'Volver a este flujo'),
    run: async ({ flow: ref }, ctx) => {
        if (!ref) {
            ctx.work(ctx.home);
            return { content: `You are back on "${ctx.home.getState().workflowName}"` };
        }
        const { path, name } = await findWorkflow(ctx, ref);
        ctx.work(await openFlowBehind(path));
        return { content: `You are now working on "${name}"` };
    },
});

export const createFlow = defineTool({
    name: 'create_flow',
    doing: 'Creando un flujo',
    description:
        'Creates an empty flow and switches you to it, like open_flow. It is not saved with its name until you call save_flow.',
    input: z.object({ name: z.string().trim().min(1) }),
    approval: () => ({ kind: 'app', detail: 'Se creará un archivo nuevo en tu carpeta de flujos.' }),
    title: ({ name }) => `Crear el flujo ${name}`,
    run: async ({ name }, ctx) => {
        const folder = (await api.workflows.getWorkspaces()).find((w) => !w.error)?.path;
        if (!folder)
            throw new ToolError('There is no folder for the flows: the person has to add one on the start screen');
        const flow = await openFlowBehind(await api.workflows.createWorkflow(folder));
        ctx.work(flow);
        flow.getState().setWorkflowName(name);
        void useHomeStore.getState().load();
        return { content: `Created. You are now working on "${name}"` };
    },
});

export const deleteFlow = defineTool({
    name: 'delete_flow',
    doing: 'Eliminando un flujo',
    description: 'Deletes another flow: its file goes to the trash of the computer. The open flow cannot be deleted.',
    input: z.object({ flow: z.string().describe('Id or name, from list_workflows') }),
    approval: async ({ flow }, ctx) => {
        const { name, path } = await findWorkflow(ctx, flow);
        return { kind: 'app', detail: `El archivo de «${name}» irá a la papelera: ${path}` };
    },
    title: ({ flow }) => `Eliminar el flujo ${flow}`,
    run: async ({ flow }, ctx) => {
        const chosen = await findWorkflow(ctx, flow);
        if (ctx.isBusy(chosen.path)) throw new ToolError('You are working on that flow: it cannot be deleted now');
        await useHomeStore.getState().deleteFlow(chosen.path);
        if ((await ctx.workflows()).some((w) => w.path === chosen.path)) throw new ToolError('It could not be deleted');
        return { content: `Deleted "${chosen.name}"` };
    },
});

export const saveFlowTool = defineTool({
    name: 'save_flow',
    doing: 'Guardando el flujo',
    description:
        'Saves the flow. If it has triggers that fire by themselves (a schedule, a folder, a message...), saving it for the first time also activates it. `active` pauses or activates it.',
    input: z.object({ active: z.boolean().optional().describe('Whether its triggers start it by themselves') }),
    approval: ({ active }, ctx) => {
        const { nodes, schedule, savedRunningAlone } = ctx.flow.getState();
        const starts = active ?? (schedule !== null || !savedRunningAlone);
        if (!runsAlone(nodes)) return { kind: 'app', detail: 'Se guardará en su archivo.' };
        return {
            kind: 'app',
            detail: starts
                ? 'Se guardará en su archivo y empezará a ejecutarse solo.'
                : 'Se guardará en su archivo, en pausa: no se ejecutará solo.',
        };
    },
    title: ({ active }) =>
        active === undefined ? 'Guardar el flujo' : active ? 'Guardar y activar el flujo' : 'Guardar y pausar el flujo',
    run: async ({ active }, ctx) => {
        if (active !== undefined && !runsAlone(ctx.flow.getState().nodes))
            throw new ToolError('This flow has no trigger that fires by itself: there is nothing to activate');
        await saveFlow(ctx.flow);
        const isActive = () => ctx.flow.getState().schedule !== null;
        if (active !== undefined && active !== isActive()) await ctx.flow.getState().setActive(active);
        if (active !== undefined && active !== isActive())
            throw new ToolError(`It was saved, but it could not be ${active ? 'activated' : 'paused'}`);
        return { content: { saved: true, ...(runsAlone(ctx.flow.getState().nodes) && { active: isActive() }) } };
    },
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
