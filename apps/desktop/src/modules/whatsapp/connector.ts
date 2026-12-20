import { SiWhatsapp } from 'react-icons/si';
import type { Connector } from '@/modules/connections/connector';
import { AccountsPanel } from './accounts-panel';
import { ACCOUNT_STATES, useWhatsAppAccounts } from './use-whatsapp-accounts';

export const whatsapp: Connector = {
    id: 'whatsapp',
    name: 'WhatsApp',
    summary: 'Envía mensajes y archivos, y empieza un flujo cuando te escriben.',
    keywords: 'mensajería chat cuenta sesión qr teléfono vincular',
    logo: { Icon: SiWhatsapp, color: '#25D366' },
    notice: 'Flux se conecta como un dispositivo vinculado. No es un cliente oficial: WhatsApp puede suspender cuentas que envían muchos mensajes o escriben a desconocidos.',
    useAccounts: () =>
        useWhatsAppAccounts().map(({ id, state }) => ({
            id,
            status: ACCOUNT_STATES[state].label,
            tone: ACCOUNT_STATES[state].tone,
        })),
    Accounts: AccountsPanel,
};
