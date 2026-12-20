import { z } from 'zod';
import type { ToolSpec } from '../model/types';
import { addNode, connectNodes, disconnectNodes, removeNode, updateFlow, updateNode } from './edit';
import { getFlow, getNodeResult, listVariables } from './read';
import { runNode } from './run';
import type { FlowTool } from './types';
import { listWorkflows } from './workflows';

export * from './types';

/** Lo único que puede hacer el asistente. Todo pasa por las mismas acciones que el editor. */
export const FLOW_TOOLS: FlowTool[] = [
    getFlow,
    listVariables,
    listWorkflows,
    getNodeResult,
    addNode,
    updateNode,
    removeNode,
    connectNodes,
    disconnectNodes,
    updateFlow,
    runNode,
];

export function toolSpecs(tools: FlowTool[]): ToolSpec[] {
    return tools.map((tool) => {
        const { $schema: _, ...inputSchema } = z.toJSONSchema(tool.input);
        return { name: tool.name, description: tool.description, inputSchema };
    });
}
