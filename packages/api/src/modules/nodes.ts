import { invoke } from '@tauri-apps/api/core';
import type { ConnectorUse, NodeSpec } from '../types';

export const nodes = {
  /** Los tipos de nodo disponibles y cómo se configuran. */
  list: () => invoke<NodeSpec[]>('cmd_list_nodes'),
  /** Los flujos guardados que usan ese conector, y con qué cuentas. Lee los archivos. */
  connectorUsers: (connector: string) => invoke<ConnectorUse[]>('cmd_connector_users', { connector }),
  /** Configuración a partir de un texto pegado, como un comando cURL. */
  import: (nodeType: string, text: string) => invoke<Record<string, unknown>>('cmd_import_node', { nodeType, text }),
  /** Lo contrario: el nodo como texto, con las `{{ }}` sin resolver. */
  export: (nodeType: string, config: Record<string, unknown>) => invoke<string>('cmd_export_node', { nodeType, config }),
};
