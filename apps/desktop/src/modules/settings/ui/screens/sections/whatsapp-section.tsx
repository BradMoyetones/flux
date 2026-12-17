import { SectionCard } from '@/modules/settings/ui/components/controls';
import { AccountsPanel } from '@/modules/whatsapp/accounts-panel';

export function WhatsAppSection() {
    return (
        <SectionCard
            title="Cuentas"
            description="Flux se conecta como un dispositivo vinculado. No es un cliente oficial: WhatsApp puede suspender cuentas que envían muchos mensajes o escriben a desconocidos."
        >
            <AccountsPanel />
        </SectionCard>
    );
}
