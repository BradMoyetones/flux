import { z } from 'zod';
import type { ToolSpec } from '../model/types';
import {
    deleteVariable,
    findChats,
    getSettings,
    listConnections,
    listMcpTools,
    setVariable,
    show,
    updateSettings,
} from './app';
import {
    addNode,
    arrange,
    connectNodes,
    disconnectNodes,
    removeNode,
    removeNote,
    setNote,
    undoChanges,
    updateFlow,
    updateNode,
} from './edit';
import { getFlow, listVariables } from './read';
import { getNodeResult, getRun, listRuns, readConsole } from './results';
import { runFlow, runNode, stopRun } from './run';
import type { FlowTool } from './types';
import { createFlow, deleteFlow, listWorkflows, openFlow, saveFlowTool } from './workflows';

export * from './types';

/** Lo único que puede hacer el asistente. Todo pasa por las mismas acciones que el editor. */
export const FLOW_TOOLS: FlowTool[] = [
    getFlow,
    addNode,
    updateNode,
    removeNode,
    connectNodes,
    disconnectNodes,
    updateFlow,
    arrange,
    setNote,
    removeNote,
    undoChanges,
    saveFlowTool,
    runNode,
    runFlow,
    stopRun,
    getNodeResult,
    listRuns,
    getRun,
    readConsole,
    listWorkflows,
    openFlow,
    createFlow,
    deleteFlow,
    listVariables,
    setVariable,
    deleteVariable,
    listConnections,
    findChats,
    listMcpTools,
    getSettings,
    updateSettings,
    show,
];

export function toolSpecs(tools: FlowTool[]): ToolSpec[] {
    return tools.map((tool) => {
        const { $schema: _, ...inputSchema } = z.toJSONSchema(tool.input);
        return { name: tool.name, description: tool.description, inputSchema };
    });
}
