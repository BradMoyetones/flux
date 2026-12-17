import { toast } from 'sonner';
import { api } from '@flux/api';
import { Button } from '@flux/ui/button';
import { confirmAction } from '@/components/confirm-dialog';
import { TimezoneSelect } from '@/components/timezone-select';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { SectionCard, SettingRow, ToggleRow } from '../../components/controls';

async function reset() {
    const ok = await confirmAction({
        title: 'Restablecer Flux',
        message: 'No se puede deshacer. Tus archivos de flujo se conservan y Flux se reinicia.',
        action: 'Restablecer',
    });
    if (ok) await api.config.factoryReset(true).catch((e) => toast.error(errorMessage(e)));
}

export function SystemSection() {
    const { runInBackground, setRunInBackground, autostart, setAutostart, timezone, setTimezone } = useUserStore();
    return (
        <>
            <SectionCard rows>
                <ToggleRow
                    title="Seguir en segundo plano"
                    description="Al cerrar la ventana, los flujos programados continúan."
                    checked={runInBackground}
                    onChange={setRunInBackground}
                />
                <ToggleRow
                    title="Abrir al iniciar sesión"
                    description="Arranca oculto, en la bandeja del sistema."
                    checked={autostart}
                    onChange={setAutostart}
                />
                <SettingRow title="Zona horaria" description="Para los flujos programados que no tengan una propia.">
                    <TimezoneSelect value={timezone} onChange={setTimezone} className="w-48" />
                </SettingRow>
            </SectionCard>
            <SectionCard rows>
                <SettingRow
                    title="Restablecer Flux"
                    description="Borra la configuración, las variables, el historial y las sesiones de WhatsApp. Tus flujos no se tocan."
                >
                    <Button variant="destructive" size="sm" onClick={reset}>
                        Restablecer…
                    </Button>
                </SettingRow>
            </SectionCard>
        </>
    );
}
