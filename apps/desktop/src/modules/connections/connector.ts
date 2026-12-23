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

/** Cómo se llama lo que se conecta: «cuenta», «servidor»… */
export interface Noun {
    one: string;
    many: string;
    masculine?: boolean;
}

/** Las frases que nombran lo que se conecta. */
export function wordsFor({ one, many, masculine }: Noun = { one: 'cuenta', many: 'cuentas' }) {
    const o = masculine ? 'o' : 'a';
    return {
        many,
        Many: many[0].toUpperCase() + many.slice(1),
        several: `Puedes tener vari${o}s y elegir un${o} en cada nodo.`,
        shared: `L${o}s comparten todos los flujos. También están en Ajustes › Conexiones.`,
        connect: `Conectar ${masculine ? 'un' : 'una'} ${one}`,
        choose: `Elegir ${one}`,
        unset: `Sin ${one}`,
        lost: `${one[0].toUpperCase() + one.slice(1)} no encontrad${o}`,
        none: `Ningun${o} conectad${o}`,
        missing: `Est${masculine ? 'e' : 'a'} ${one} no está conectad${o} aquí: elige otr${o} o conéctal${o}`,
        pick: (name: string) => `Elige ${masculine ? 'el' : 'la'} ${one} de ${name}`,
    };
}

/** Un servicio con cuentas. Los nodos que lo usan dicen su `id` en Rust (`NodeSpec.connector`). */
export interface Connector {
    id: string;
    name: string;
    summary: string;
    /** Otras palabras con las que se puede buscar. */
    keywords: string;
    logo: { Icon: IconType; color?: string };
    /** Sin él, «cuenta». */
    noun?: Noun;
    /** Lo que hay que saber antes de conectarlo. */
    notice?: string;
    /** Dónde se elige en el nodo, si no es lo primero que se ve. */
    where?: string;
    /** Sus cuentas: como hook, y una vez. */
    useAccounts: () => ConnectedAccount[];
    accounts: () => ConnectedAccount[];
    /** Si ya se sabe qué cuentas hay. Sin él, se saben desde el principio. */
    loaded?: () => boolean;
    /** Vuelve a pedir permiso para una que dejó de darlo. */
    reconnect?: (account: string) => void;
    /** Añadir, revisar y quitar cuentas. */
    Accounts: ComponentType;
}

/** Si esa cuenta no está conectada aquí: la quitaron, o el flujo viene de otro equipo. */
export const isLost = (connector: Connector, accounts: ConnectedAccount[], account: string) =>
    (connector.loaded?.() ?? true) && !accounts.some((a) => a.id === account);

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
export function whoUses(users: ConnectorUse[], account: string, masculine = false): string {
    const it = masculine ? 'lo' : 'la';
    const names = users.filter((u) => u.accounts.includes(account)).map((u) => `«${u.name}»`);
    if (!names.length) return '';
    const shown = names.slice(0, 3).join(', ') + (names.length > 3 ? ` y ${names.length - 3} más` : '');
    return names.length === 1
        ? `El flujo ${shown} ${it} usa y dejará de funcionar.`
        : `Los flujos ${shown} ${it} usan y dejarán de funcionar.`;
}
