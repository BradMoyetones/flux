import { googleConnectors } from '@/modules/google/connectors';
import { mcp } from '@/modules/mcp/connector';
import { oauth2 } from '@/modules/oauth/connector';
import { whatsapp } from '@/modules/whatsapp/connector';
import type { ConnectedAccount, Connector } from './connector';

/** Lo que se puede conectar. Un servicio nuevo se añade aquí. */
export const CONNECTORS: Connector[] = [whatsapp, ...googleConnectors, mcp, oauth2];

/** Las cuentas de un conector, fuera de un componente. */
export const accountsOf = (id: string | undefined): ConnectedAccount[] =>
    CONNECTORS.find((c) => c.id === id)?.accounts() ?? [];

export interface Connection {
    connector: Connector;
    accounts: ConnectedAccount[];
}

/** Cada conector con sus cuentas. */
export function useConnections(): Connection[] {
    // La lista es fija, así que los hooks se llaman siempre en el mismo orden.
    return CONNECTORS.map((connector) => ({ connector, accounts: connector.useAccounts() }));
}
