import { LuKeyRound } from 'react-icons/lu';
import type { OauthAccess } from '@flux/api';
import type { ConnectedAccount, Connector } from '@/modules/connections/connector';
import { useUserStore } from '@/shared/stores/user-store';
import { Accesses } from './accesses';
import { reconnect } from './connect';

const shown = ({ name, flow, renews, expired }: OauthAccess): ConnectedAccount =>
    expired
        ? { id: name, status: 'Ya no da permiso', tone: 'danger', detail: 'conéctalo de nuevo' }
        : {
              id: name,
              status: flow === 'user' ? 'Con tu cuenta' : 'De servidor a servidor',
              tone: 'success',
              detail: renews ? 'se renueva solo' : 'no se renueva solo',
          };

export const oauth2: Connector = {
    id: 'oauth2',
    name: 'OAuth 2.0',
    summary: 'Entra en cualquier API que use OAuth, con permisos que se renuevan solos.',
    keywords: 'oauth2 token bearer autenticacion http api client credentials pkce',
    logo: { Icon: LuKeyRound },
    noun: { one: 'acceso', many: 'accesos', masculine: true },
    where: 'Elígelo en Autenticación › OAuth 2.0.',
    useAccounts: () => useUserStore((s) => s.oauth).map(shown),
    accounts: () => useUserStore.getState().oauth.map(shown),
    reconnect,
    Accounts: Accesses,
};
