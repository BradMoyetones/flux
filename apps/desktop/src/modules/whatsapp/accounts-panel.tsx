import { useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { Plus, Power, PowerOff, Smartphone, Trash2 } from 'lucide-react';
import { api, type WhatsAppAccount } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Spinner } from '@flux/ui/spinner';
import { confirmAction } from '@/components/confirm-dialog';
import { TONE_DOT, whoUses } from '@/modules/connections/connector';
import { errorMessage } from '@/shared/utils/error-message';
import { ACCOUNT_STATES, useWhatsAppAccounts } from './use-whatsapp-accounts';

/** Crear, vincular, detener y eliminar cuentas. Lo usan su página de Conexiones y el diálogo de los nodos. */
export function AccountsPanel() {
    const accounts = useWhatsAppAccounts();
    const [name, setName] = useState('');
    const [busy, setBusy] = useState<string | null>(null);

    const run = async (id: string, action: () => Promise<void>) => {
        setBusy(id);
        try {
            await action();
        } catch (e) {
            toast.error(errorMessage(e));
        } finally {
            setBusy(null);
        }
    };

    const create = () => {
        const id = name.trim();
        if (!id) return;
        if (accounts.some((a) => a.id === id)) {
            toast.error(`Ya existe una cuenta llamada "${id}"`);
            return;
        }
        run(id, async () => {
            await api.whatsapp.start(id);
            setName('');
        });
    };

    const remove = async (id: string) => {
        // Sin la lista se puede borrar igual: solo falta el detalle del aviso.
        const users = await api.nodes.connectorUsers('whatsapp').catch(() => []);
        const ok = await confirmAction({
            title: `Eliminar la cuenta «${id}»`,
            message: `Se desvinculará del teléfono y se borrarán sus datos. ${whoUses(users, id)}`.trim(),
            action: 'Eliminar',
        });
        if (!ok) return;
        run(id, async () => {
            if (!(await api.whatsapp.remove(id))) {
                toast.warning(
                    'Cuenta eliminada, pero WhatsApp no respondió. Quita Flux desde el teléfono, en Dispositivos vinculados.'
                );
            }
        });
    };

    return (
        <div className="flex flex-col gap-3">
            <form
                className="flex gap-2"
                onSubmit={(e) => {
                    e.preventDefault();
                    create();
                }}
            >
                <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    aria-label="Nombre de la cuenta nueva"
                    placeholder="Nombre de la cuenta (ej: personal, trabajo)"
                />
                <Button type="submit" disabled={!name.trim() || busy !== null}>
                    <Plus />
                    Vincular
                </Button>
            </form>

            {accounts.length === 0 && (
                <div className="py-6 text-center text-xs text-muted-foreground">
                    <Smartphone className="mx-auto mb-2 size-8 opacity-30" />
                    Todavía no hay cuentas. Escribe un nombre para vincular tu WhatsApp.
                </div>
            )}

            {accounts.map((account) => (
                <AccountRow
                    key={account.id}
                    account={account}
                    busy={busy === account.id}
                    onStart={() => run(account.id, () => api.whatsapp.start(account.id))}
                    onStop={() => run(account.id, () => api.whatsapp.stop(account.id))}
                    onRemove={() => remove(account.id)}
                />
            ))}
        </div>
    );
}

function AccountRow({
    account,
    busy,
    onStart,
    onStop,
    onRemove,
}: {
    account: WhatsAppAccount;
    busy: boolean;
    onStart: () => void;
    onStop: () => void;
    onRemove: () => void;
}) {
    const { label, tone, action } = ACCOUNT_STATES[account.state];
    const owner = [account.name, account.phone].filter(Boolean).join(' · ');

    return (
        <article className="rounded-lg border bg-card p-3">
            <div className="flex items-center gap-3">
                <span className={cn('size-2 shrink-0 rounded-full', TONE_DOT[tone])} aria-hidden />
                <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{account.id}</p>
                    <p className="text-xs text-muted-foreground" role="status">
                        {label} desde{' '}
                        {new Date(account.since).toLocaleString('es', { dateStyle: 'short', timeStyle: 'short' })}
                        {owner && ` · ${owner}`}
                    </p>
                </div>
                {busy && <Spinner />}
                {action ? (
                    <Button variant="outline" size="sm" onClick={onStart} disabled={busy}>
                        <Power />
                        {action}
                    </Button>
                ) : (
                    <Button variant="outline" size="sm" onClick={onStop} disabled={busy}>
                        <PowerOff />
                        {account.state === 'awaiting_qr' ? 'Cancelar' : 'Detener'}
                    </Button>
                )}
                <Button
                    variant="destructive"
                    size="icon-sm"
                    aria-label={`Eliminar ${account.id}`}
                    onClick={onRemove}
                    disabled={busy}
                >
                    <Trash2 />
                </Button>
            </div>

            {account.reason && (
                <p className={cn('mt-2 text-xs', tone === 'danger' ? 'text-destructive' : 'text-muted-foreground')}>
                    {account.reason}
                </p>
            )}

            {account.qr && (
                <div className="mt-3 flex flex-col items-center gap-2 border-t pt-3 text-center text-xs text-muted-foreground">
                    <div className="rounded-lg bg-white p-3">
                        <QRCodeSVG value={account.qr} size={220} level="M" title="Código QR para vincular WhatsApp" />
                    </div>
                    En el teléfono: WhatsApp → Dispositivos vinculados → Vincular un dispositivo
                </div>
            )}
        </article>
    );
}
