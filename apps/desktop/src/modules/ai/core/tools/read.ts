import { z } from 'zod';
import { api, type NodeSpec } from '@flux/api';
import { docToState, workflowToDoc, type DocState } from '@/modules/flows/core/flow-document';
import { isDirty } from '@/modules/flows/core/flow-store';
import { groupsOf, toCanvasNote } from '@/modules/flows/core/notes';
import { connectionView, nodeView } from './shared';
import { defineTool } from './types';
import { findWorkflow } from './workflows';

export const getFlow = defineTool({
    name: 'get_flow',
    doing: 'Leyendo el flujo',
    description:
        'Returns the flow you are working on as it is now, unsaved changes included: name, the inputs it asks for, its nodes (name, type, config, place and the status of their last test), its connections, its notes and groups, and whether it is saved, active or running. Call it before changing the flow and whenever you need to know its state. With `flow`, reads another one as it is saved.',
    input: z.object({ flow: z.string().optional().describe('Id or name of another flow, from list_workflows') }),
    title: ({ flow }) => (flow ? `Leer el flujo ${flow}` : 'Leer el flujo'),
    run: async ({ flow }, ctx) => {
        if (flow) {
            const { path } = await findWorkflow(ctx, flow);
            return { content: flowView(docToState(workflowToDoc(await api.workflows.getWorkflow(path))), ctx.specs) };
        }
        const state = ctx.flow.getState();
        return {
            content: {
                ...flowView(state, ctx.specs),
                saved: !isDirty(state),
                running: state.isExecuting,
                ...(state.savedRunningAlone && { active: state.schedule !== null, nextRun: state.schedule?.nextRun }),
            },
        };
    },
});

function flowView({ workflowName, description, inputs, overlap, nodes, edges, notes = [] }: DocState, specs: NodeSpec[]) {
    const groups = groupsOf(notes, nodes);
    return {
        name: workflowName,
        description,
        ...(inputs?.length && { inputs }),
        ...(overlap !== 'skip' && { overlap }),
        nodes: nodes.map((node) => ({
            ...nodeView(node, specs.find((s) => s.type === node.type)),
            position: { x: Math.round(node.position.x), y: Math.round(node.position.y) },
        })),
        connections: edges.map((edge) => connectionView(edge, nodes)),
        ...(notes.length && {
            notes: notes.map((note) => {
                const inside = nodes.filter((n) => groups.get(n.id) === note.id).map((n) => n.data.name);
                return { ...toCanvasNote(note), ...(inside.length && { nodes: inside }) };
            }),
        }),
    };
}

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
