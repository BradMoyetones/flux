import { invoke } from '@tauri-apps/api/core';
import type { ActiveWorkflows, Given, Workflow } from '../types';

export const execution = {
  /** Con `from`, un disparador, solo se ejecuta lo que cuelga de él. `inputs`: los datos de entrada que no van por defecto. */
  executeWorkflow: (workflow: Workflow, from: string | undefined, inputs: Given) =>
    invoke<void>('cmd_execute_workflow', { workflow, from, inputs }),
  stopWorkflow: (workflowId: string) => invoke<void>('cmd_stop_workflow', { workflowId }),
  /** Ejecuta un solo nodo con los datos que dejaron los anteriores. Su resultado llega por evento. */
  testNode: (workflow: Workflow, nodeId: string, inputs: Given) =>
    invoke<void>('cmd_test_node', { workflow, nodeId, inputs }),
  stopTest: (nodeId: string) => invoke<void>('cmd_stop_test', { nodeId }),
  getActiveWorkflows: () => invoke<ActiveWorkflows>('cmd_get_active_workflows'),
};
