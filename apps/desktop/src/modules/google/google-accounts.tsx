import { useState } from 'react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { Check, Plus, RotateCcw, Unplug } from 'lucide-react';
import { api, type GoogleAccount, type GoogleService } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Spinner } from '@flux/ui/spinner';
import { Toggle } from '@flux/ui/toggle';
import { confirmAction } from '@/components/confirm-dialog';
import { TONE_DOT, whoUses } from '@/modules/connections/connector';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { ClientSetup } from './client-setup';
import { SERVICES } from './services';

const nameOf = (id: GoogleService) => SERVICES.find((s) => s.id === id)!.name;

/** Las cuentas de Google, vistas desde uno de sus servicios. */
export function GoogleAccounts({ service }: { service: GoogleService }) {
    const { clientId, accounts } = useUserStore((s) => s.google);
    const [changing, setChanging] = useState(false);
    const [also, setAlso] = useState<GoogleService[]>([]);
    /** Se está esperando a que la persona acepte en el navegador. */
    const [waiting, setWaiting] = useState(false);

    if (!clientId || changing) {
        return (
            <ClientSetup onDone={() => setChanging(false)} onCancel={clientId ? () => setChanging(false) : undefined} />
        );
    }

    const connect = async (services: GoogleService[], account?: string) => {
        setWaiting(true);
        try {
            toast.success(`${await api.google.connect(services, account)} está conectada`);
            setAlso([]);
        } catch (e) {
            toast.error(errorMessage(e));
        } finally {
            setWaiting(false);
        }
    };

    const disconnect = async ({ email, services }: GoogleAccount) => {
        const users = await api.nodes.connectorUsers(service).catch(() => []);
        const others = services.filter((s) => s !== service).map(nameOf);
        const after = others.length
            ? `La cuenta sigue conectada para ${others.join(', ')}, y Google retira el permiso cuando quites el último.`
            : 'Google le retira el permiso a Flux.';
        const ok = await confirmAction({
            title: `Dejar de usar ${nameOf(service)} con «${email}»`,
            message: `${after} ${whoUses(users, email)}`.trim(),
            action: 'Desconectar',
        });
        if (ok) await api.google.disconnect(email, service).catch((e) => toast.error(errorMessage(e)));
    };

    return (
        <div className="flex flex-col gap-3">
            {accounts.map((account) => {
                const active = account.services.includes(service);
                const { label, tone } = !active
                    ? { label: `Sin ${nameOf(service)}`, tone: 'neutral' as const }
                    : account.expired
                      ? { label: 'Google cerró la sesión', tone: 'danger' as const }
                      : { label: 'Conectada', tone: 'success' as const };
                return (
                    <article key={account.email} className="flex items-center gap-3 rounded-lg border bg-card p-3">
                        <span className={cn('size-2 shrink-0 rounded-full', TONE_DOT[tone])} aria-hidden />
                        <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{account.email}</p>
                            <p className="text-xs text-muted-foreground">{label}</p>
                        </div>
                        {(!active || account.expired) && (
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={waiting}
                                onClick={() => connect([service], account.email)}
                            >
                                {active ? <RotateCcw /> : <Plus />}
                                {active ? 'Conectar de nuevo' : 'Activar'}
                            </Button>
                        )}
                        {active && (
                            <Button
                                variant="destructive"
                                size="icon-sm"
                                aria-label={`Desconectar ${account.email}`}
                                title="Desconectar"
                                disabled={waiting}
                                onClick={() => disconnect(account)}
                            >
                                <Unplug />
                            </Button>
                        )}
                    </article>
                );
            })}

            {waiting ? (
                <div className="flex items-center gap-3 rounded-lg border border-dashed p-3" role="status">
                    <Spinner />
                    <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                        Elige la cuenta y acepta en el navegador. Deja marcadas todas las casillas.
                    </p>
                    <Button variant="outline" size="sm" onClick={() => api.google.cancel()}>
                        Cancelar
                    </Button>
                </div>
            ) : (
                <div className="flex flex-col gap-2 rounded-lg border border-dashed p-3">
                    <p className="text-xs text-muted-foreground">Además de {nameOf(service)}, con el mismo permiso:</p>
                    <div className="flex flex-wrap gap-1.5">
                        {SERVICES.filter((s) => s.id !== service).map(({ id, name, logo: { Icon, color } }) => (
                            <Toggle
                                key={id}
                                variant="outline"
                                size="sm"
                                pressed={also.includes(id)}
                                onPressedChange={(on) => setAlso(on ? [...also, id] : also.filter((s) => s !== id))}
                            >
                                <Icon style={{ color }} />
                                {name}
                                {also.includes(id) && <Check />}
                            </Toggle>
                        ))}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-2">
                        <Button onClick={() => connect([service, ...also])}>
                            <Plus />
                            {accounts.length ? 'Conectar otra cuenta' : 'Conectar una cuenta'}
                        </Button>
                        <Button variant="ghost" onClick={() => setChanging(true)}>
                            Cambiar la app de Google Cloud
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}
