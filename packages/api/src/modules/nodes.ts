import { invoke } from '@tauri-apps/api/core';
import type { NodeSpec } from '../types';

export const nodes = {
  /** Los tipos de nodo disponibles y cómo se configuran. */
  list: () => invoke<NodeSpec[]>('cmd_list_nodes'),
};
