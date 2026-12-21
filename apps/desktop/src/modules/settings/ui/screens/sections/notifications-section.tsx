import { Bell } from 'lucide-react';
import { toast } from 'sonner';
import { api, type NotificationConfig } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { SectionCard, ToggleRow } from '../../components/controls';

const OFF = 'Activa las notificaciones de escritorio para usar esto.';

export function NotificationsSection() {
    const { notifications, updateNotificationConfig } = useUserStore();
    const off = !notifications.desktopEnabled;
    const bind = (key: Exclude<keyof NotificationConfig, 'quietFrom' | 'quietTo'>) => ({
        checked: notifications[key],
        onChange: (checked: boolean) => updateNotificationConfig({ [key]: checked }),
        disabled: off && key !== 'desktopEnabled',
    });

    const time = (key: 'quietFrom' | 'quietTo', label: string) => (
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {label}
            <Input
                type="time"
                value={notifications[key]}
                disabled={off}
                // Vacío mientras se borra para escribir otra.
                onChange={(e) => e.target.value && updateNotificationConfig({ [key]: e.target.value })}
                className="w-34 text-foreground"
            />
        </label>
    );

    return (
        <>
            <SectionCard rows>
                <ToggleRow
                    title="Notificaciones de escritorio"
                    description="Avisos del sistema cuando pasa algo en tus flujos."
                    {...bind('desktopEnabled')}
                />
            </SectionCard>
            <SectionCard title="Cómo avisar" description={off ? OFF : undefined} rows>
                <ToggleRow
                    title="Solo en segundo plano"
                    description="Sin avisos mientras estás usando Flux."
                    {...bind('onlyWhenUnfocused')}
                />
                <ToggleRow title="Sonido" {...bind('sound')} />
                <ToggleRow
                    title="Horario de silencio"
                    description="Sin avisos entre esas horas."
                    {...bind('quietHours')}
                >
                    {notifications.quietHours && (
                        <>
                            {time('quietFrom', 'Desde')}
                            {time('quietTo', 'Hasta')}
                        </>
                    )}
                </ToggleRow>
            </SectionCard>
            <SectionCard title="Avisar cuando" description={off ? OFF : undefined} rows>
                <ToggleRow title="Un flujo termina bien" {...bind('onFlowSuccess')} />
                <ToggleRow title="Un flujo falla" {...bind('onFlowError')} />
                <ToggleRow title="WhatsApp se desconecta" {...bind('onSessionDisconnect')} />
            </SectionCard>
            <div className="flex items-center gap-3 px-1">
                <Button
                    variant="outline"
                    size="sm"
                    disabled={off}
                    onClick={() => api.notifications.testNotification().catch((e) => toast.error(errorMessage(e)))}
                >
                    <Bell />
                    Probar un aviso
                </Button>
                {off && <p className="text-xs text-muted-foreground">Con los avisos apagados no llegaría ninguno.</p>}
            </div>
        </>
    );
}
