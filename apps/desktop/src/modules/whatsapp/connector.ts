import { SiWhatsapp } from 'react-icons/si';
import type { WhatsAppAccount } from '@flux/api';
import type { ConnectedAccount, Connector } from '@/modules/connections/connector';
import { AccountsPanel } from './accounts-panel';
import { ACCOUNT_STATES, useWhatsAppAccounts, whatsAppAccounts, whatsAppLoaded } from './use-whatsapp-accounts';

const shown = ({ id, state, phone, reason }: WhatsAppAccount): ConnectedAccount => ({
    id,
    status: ACCOUNT_STATES[state].label,
    tone: ACCOUNT_STATES[state].tone,
    detail: [phone, reason].filter(Boolean).join(' · '),
});

export const whatsapp: Connector = {
    id: 'whatsapp',
    name: 'WhatsApp',
    summary: 'Envía mensajes y archivos, y empieza un flujo cuando te escriben.',
    keywords: 'mensajería chat cuenta sesión qr teléfono vincular',
    logo: { Icon: SiWhatsapp, color: '#25D366' },
    notice: 'Flux se conecta como un dispositivo vinculado. No es un cliente oficial: WhatsApp puede suspender cuentas que envían muchos mensajes o escriben a desconocidos.',
    useAccounts: () => useWhatsAppAccounts().map(shown),
    accounts: () => whatsAppAccounts().map(shown),
    loaded: whatsAppLoaded,
    Accounts: AccountsPanel,
};
