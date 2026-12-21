import { useEffect } from 'react';
import { create } from 'zustand';
import { api, WHATSAPP_ACCOUNTS_EVENT, type WhatsAppAccount, type WhatsAppAccountState } from '@flux/api';
import type { Tone } from '@/modules/connections/connector';

/**
 * Copia de las cuentas de WhatsApp para la interfaz. La fuente de verdad es Rust
 * (`WhatsAppManager`): aquí se pide la lista una vez y después solo se aplican eventos.
 */
const useStore = create<{ accounts: WhatsAppAccount[]; loaded: boolean }>(() => ({ accounts: [], loaded: false }));

let subscription: Promise<void> | undefined;

async function subscribe() {
    let updated = false;
    await api.events.listen<WhatsAppAccount[]>(WHATSAPP_ACCOUNTS_EVENT, (event) => {
        updated = true;
        useStore.setState({ accounts: event.payload, loaded: true });
    });
    const accounts = await api.whatsapp.listAccounts();
    // Un evento recibido mientras llegaba la lista es más reciente que ella.
    if (!updated) useStore.setState({ accounts, loaded: true });
}

export function useWhatsAppAccounts(): WhatsAppAccount[] {
    useEffect(() => {
        subscription ??= subscribe().catch((e) => {
            subscription = undefined;
            console.error('No se pudieron leer las cuentas de WhatsApp:', e);
        });
    }, []);
    return useStore((s) => s.accounts);
}

export const whatsAppAccounts = () => useStore.getState().accounts;
export const whatsAppLoaded = () => useStore.getState().loaded;

/** Cómo se muestra cada estado y qué acción lo resuelve (`null`: ya está en marcha). */
export const ACCOUNT_STATES: Record<WhatsAppAccountState, { label: string; tone: Tone; action: string | null }> = {
    stopped: { label: 'Detenida', tone: 'neutral', action: 'Conectar' },
    starting: { label: 'Conectando…', tone: 'warning', action: null },
    awaiting_qr: { label: 'Esperando QR', tone: 'warning', action: null },
    connected: { label: 'Conectada', tone: 'success', action: null },
    reconnecting: { label: 'Reconectando…', tone: 'warning', action: null },
    logged_out: { label: 'Sesión cerrada', tone: 'danger', action: 'Vincular' },
    replaced: { label: 'Abierta en otro sitio', tone: 'danger', action: 'Conectar' },
    blocked: { label: 'Bloqueada', tone: 'danger', action: 'Reintentar' },
    error: { label: 'Error', tone: 'danger', action: 'Reintentar' },
};
