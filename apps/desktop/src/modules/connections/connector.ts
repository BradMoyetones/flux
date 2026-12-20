import { useEffect, useState, type ComponentType } from 'react';
import { api, type ConnectorUse } from '@flux/api';
import type { IconType } from 'react-icons';

export type Tone = 'neutral' | 'success' | 'warning' | 'danger';

export const TONE_DOT: Record<Tone, string> = {
    neutral: 'bg-muted-foreground/40',
    success: 'bg-emerald-500',
    warning: 'bg-amber-500',
    danger: 'bg-destructive',
};

export interface ConnectedAccount {
    id: string;
    /** Su estado, en una palabra o dos. */
    status: string;
    tone: Tone;
    /** Algo más sobre ella: de quién es o qué le pasa. */
    detail?: string;
}

/** Un servicio con cuentas. Los nodos que lo usan dicen su `id` en Rust (`NodeSpec.connector`). */
export interface Connector {
    id: string;
    name: string;
    summary: string;
    /** Otras palabras con las que se puede buscar. */
    keywords: string;
    logo: { Icon: IconType; color?: string };
    /** Lo que hay que saber antes de conectarlo. */
    notice?: string;
    /** Sus cuentas: como hook, y una vez. */
    useAccounts: () => ConnectedAccount[];
    accounts: () => ConnectedAccount[];
    /** Añadir, revisar y quitar cuentas. */
    Accounts: ComponentType;
}

/** Los flujos guardados que usan el conector. `null` mientras se leen. */
export function useConnectorUsers(connector: string): ConnectorUse[] | null {
    const [users, setUsers] = useState<ConnectorUse[] | null>(null);
    useEffect(() => {
        api.nodes
            .connectorUsers(connector)
            .then(setUsers)
            .catch((e) => {
                console.error('No se pudo saber qué flujos usan el conector:', e);
                setUsers([]);
            });
    }, [connector]);
    return users;
}

/** Para avisar antes de quitar una cuenta: qué flujos dejan de funcionar. Vacío si ninguno la usa. */
export function whoUses(users: ConnectorUse[], account: string): string {
    const names = users.filter((u) => u.accounts.includes(account)).map((u) => `«${u.name}»`);
    if (!names.length) return '';
    const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` y ${names.length - 3} más` : '');
    return names.length === 1
        ? `El flujo ${shown} la usa y dejará de funcionar.`
        : `Los flujos ${shown} la usan y dejarán de funcionar.`;
}
