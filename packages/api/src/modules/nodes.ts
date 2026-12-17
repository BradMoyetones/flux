import { invoke } from '@tauri-apps/api/core';
import type { NodeSpec } from '../types';

export const nodes = {
  /** Los tipos de nodo disponibles y cómo se configuran. */
  list: () => invoke<NodeSpec[]>('cmd_list_nodes'),
  /** Configuración a partir de un texto pegado, como un comando cURL. */
  import: (nodeType: string, text: string) => invoke<Record<string, unknown>>('cmd_import_node', { nodeType, text }),
};
