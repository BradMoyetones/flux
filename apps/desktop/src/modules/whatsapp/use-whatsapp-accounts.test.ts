import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import type { WhatsAppAccount } from '@flux/api';

const account = (id: string, state: WhatsAppAccount['state']): WhatsAppAccount =>
    ({ id, state, reason: null, since: 0, qr: null, phone: null, name: null });

let emit: (accounts: WhatsAppAccount[]) => void;
let resolveList: (accounts: WhatsAppAccount[]) => void;

vi.mock('@flux/api', () => ({
    WHATSAPP_ACCOUNTS_EVENT: 'whatsapp://accounts',
    api: {
        events: {
            listen: async (_: string, handler: (e: { payload: WhatsAppAccount[] }) => void) => {
                emit = (payload) => handler({ payload });
            },
        },
        whatsapp: { listAccounts: () => new Promise((resolve) => { resolveList = resolve; }) },
    },
}));

beforeEach(() => {
    vi.resetModules();
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
});

async function mount() {
    const { useWhatsAppAccounts } = await import('./use-whatsapp-accounts');
    const host = document.createElement('div');
    const View = () => useWhatsAppAccounts().map((a) => `${a.id}:${a.state}`).join(' ');
    await act(async () => createRoot(host).render(createElement(View)));
    return host;
}

it('muestra la lista inicial y aplica los cambios que llegan después', async () => {
    const host = await mount();
    await act(async () => resolveList([account('a', 'connected')]));
    expect(host.textContent).toBe('a:connected');
    await act(async () => emit([account('a', 'logged_out')]));
    expect(host.textContent).toBe('a:logged_out');
});

it('una lista que llega tarde no pisa un cambio más reciente', async () => {
    const host = await mount();
    await act(async () => emit([account('a', 'connected')]));
    await act(async () => resolveList([account('a', 'starting')]));
    expect(host.textContent).toBe('a:connected');
});
