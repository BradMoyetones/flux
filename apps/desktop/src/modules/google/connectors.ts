import { createElement } from 'react';
import type { GoogleAccount, GoogleService } from '@flux/api';
import type { ConnectedAccount, Connector } from '@/modules/connections/connector';
import { useUserStore } from '@/shared/stores/user-store';
import { GoogleAccounts } from './google-accounts';
import { SERVICES } from './services';

const shown = (accounts: GoogleAccount[], service: GoogleService): ConnectedAccount[] =>
    accounts
        .filter((a) => a.services.includes(service))
        .map(({ email, expired }) =>
            expired
                ? {
                      id: email,
                      status: 'Sesión cerrada',
                      tone: 'danger',
                      detail: 'Google ya no acepta el permiso: vuelve a conectarla',
                  }
                : { id: email, status: 'Conectada', tone: 'success' }
        );

/** Los servicios de Google comparten sus cuentas: cada una dice cuáles tiene activados. */
export const googleConnectors: Connector[] = SERVICES.map((service) => ({
    ...service,
    useAccounts: () =>
        shown(
            useUserStore((s) => s.google.accounts),
            service.id
        ),
    accounts: () => shown(useUserStore.getState().google.accounts, service.id),
    Accounts: () => createElement(GoogleAccounts, { service: service.id }),
}));
