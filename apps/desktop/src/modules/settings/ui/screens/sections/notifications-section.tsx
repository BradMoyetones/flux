import { Bell } from 'lucide-react';
import { toast } from 'sonner';
import { api } from '@flux/api';
import { Button } from '@flux/ui/button';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { SectionCard, ToggleRow } from '../../components/controls';

export function NotificationsSection() {
    const { notifications, updateNotificationConfig } = useUserStore();
    const off = !notifications.desktopEnabled;
    const bind = (key: keyof typeof notifications) => ({
        checked: notifications[key],
        onChange: (checked: boolean) => updateNotificationConfig({ [key]: checked }),
        disabled: off && key !== 'desktopEnabled',
    });

    return (
        <>
            <SectionCard rows>
                <ToggleRow
                    title="Notificaciones de escritorio"
                    description="Avisos del sistema cuando pasa algo en tus flujos."
                    {...bind('desktopEnabled')}
                />
                <ToggleRow
                    title="Solo en segundo plano"
                    description="Sin avisos mientras estás usando Flux."
                    {...bind('onlyWhenUnfocused')}
                />
                <ToggleRow title="Sonido" {...bind('sound')} />
                <ToggleRow
                    title="Horario de silencio"
                    description="Sin avisos entre las 22:00 y las 07:00."
                    {...bind('quietHours')}
                />
            </SectionCard>
            <SectionCard title="Avisar cuando" rows>
                <ToggleRow title="Un flujo termina bien" {...bind('onFlowSuccess')} />
                <ToggleRow title="Un flujo falla" {...bind('onFlowError')} />
                <ToggleRow title="WhatsApp se desconecta" {...bind('onSessionDisconnect')} />
            </SectionCard>
            <div className="px-1">
                <Button
                    variant="outline"
                    size="sm"
                    disabled={off}
                    onClick={() => api.notifications.testNotification().catch((e) => toast.error(errorMessage(e)))}
                >
                    <Bell />
                    Probar un aviso
                </Button>
            </div>
        </>
    );
}
