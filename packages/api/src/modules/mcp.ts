import { invoke } from '@tauri-apps/api/core';
import type { McpPermission, McpTool, NewMcpServer } from '../types';

/** Los servidores están en la configuración (`AppConfig.mcp`): lo que cambia aquí llega por `config://changed`. */
export const mcp = {
    /** Si pide una cuenta, abre el navegador y termina cuando la persona acepta. */
    connect: (server: NewMcpServer) => invoke<void>('cmd_mcp_connect', { server }),
    cancel: () => invoke<void>('cmd_mcp_cancel'),
    remove: (name: string) => invoke<void>('cmd_mcp_remove', { name }),
    tools: (name: string) => invoke<McpTool[]>('cmd_mcp_tools', { name }),
    /** `null` vuelve a lo que diga el servidor. */
    allow: (name: string, tool: string, permission: McpPermission | null) =>
        invoke<void>('cmd_mcp_allow', { name, tool, permission }),
};
