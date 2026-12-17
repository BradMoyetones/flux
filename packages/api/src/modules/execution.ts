import { invoke } from '@tauri-apps/api/core';
import type { ActiveWorkflows, Workflow } from '../types';

export const execution = {
  executeWorkflow: (workflow: Workflow) => invoke<void>('cmd_execute_workflow', { workflow }),
  stopWorkflow: (workflowId: string) => invoke<void>('cmd_stop_workflow', { workflowId }),
  /** Ejecuta un solo nodo con los datos que dejaron los anteriores. Su resultado llega por evento. */
  testNode: (workflow: Workflow, nodeId: string) => invoke<void>('cmd_test_node', { workflow, nodeId }),
  stopTest: (nodeId: string) => invoke<void>('cmd_stop_test', { nodeId }),
  getActiveWorkflows: () => invoke<ActiveWorkflows>('cmd_get_active_workflows'),
};
