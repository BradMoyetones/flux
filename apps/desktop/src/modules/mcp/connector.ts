import { SiModelcontextprotocol } from 'react-icons/si';
import type { McpServer } from '@flux/api';
import type { ConnectedAccount, Connector } from '@/modules/connections/connector';
import { useUserStore } from '@/shared/stores/user-store';
import { McpServers } from './mcp-servers';

const shown = ({ name, url, command, expired }: McpServer): ConnectedAccount =>
    expired
        ? {
              id: name,
              status: 'Sin acceso',
              tone: 'danger',
              detail: 'Ya no acepta la clave o el permiso: conéctalo de nuevo',
          }
        : { id: name, status: 'Conectado', tone: 'success', detail: url || command };

export const mcp: Connector = {
    id: 'mcp',
    name: 'Servidor MCP',
    summary: 'Usa las herramientas de otro programa o servicio, y deja que un agente las elija.',
    keywords: 'model context protocol herramientas tools agente servidor remoto api',
    logo: { Icon: SiModelcontextprotocol },
    noun: { one: 'servidor', many: 'servidores', masculine: true },
    notice: 'Un servidor MCP puede leer y cambiar lo que su dueño le deje. Conecta solo los que conoces, y decide qué herramientas puede usar un agente sin preguntarte.',
    useAccounts: () => useUserStore((s) => s.mcp).map(shown),
    accounts: () => useUserStore.getState().mcp.map(shown),
    Accounts: McpServers,
};
