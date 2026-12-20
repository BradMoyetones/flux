import { useEffect, useMemo, useState } from 'react';
import { Settings } from 'lucide-react';
import { cn } from 'cn';
import { api, type WhatsAppChat } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { AccountsDialog } from '@/modules/connections/accounts-dialog';
import { TONE_DOT } from '@/modules/connections/connector';
import { whatsapp } from '@/modules/whatsapp/connector';
import { ACCOUNT_STATES, useWhatsAppAccounts } from '@/modules/whatsapp/use-whatsapp-accounts';
import { errorMessage } from '@/shared/utils/error-message';
import type { CustomFieldProps } from './config-form';

/** Contactos o grupos de la cuenta elegida en el nodo, si está conectada. */
function useChats(config: Record<string, unknown>, kind: 'contacts' | 'groups') {
    const accountId = String(config.sessionId || 'default');
    const connected = useWhatsAppAccounts().some((a) => a.id === accountId && a.state === 'connected');
    const [chats, setChats] = useState<WhatsAppChat[]>([]);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        setChats([]);
        setError(null);
        if (!connected) return;
        let current = true;
        api.whatsapp[kind](accountId)
            .then((list) => current && setChats(list))
            .catch((e) => current && setError(errorMessage(e)));
        return () => {
            current = false;
        };
    }, [accountId, connected, kind]);

    return { chats, connected, error: error && <p className="text-[11px] text-destructive">{error}</p> };
}

export function WhatsAppAccountField({ id, value, onChange }: CustomFieldProps) {
    const accounts = useWhatsAppAccounts();
    const account = accounts.find((a) => a.id === value);
    const [managing, setManaging] = useState(false);

    return (
        <>
            <div className="flex gap-1.5">
                <Select value={value} onValueChange={(sessionId) => onChange({ sessionId })}>
                    <SelectTrigger id={id} className="flex-1 text-xs">
                        <SelectValue placeholder="Seleccionar cuenta" />
                    </SelectTrigger>
                    <SelectContent>
                        {!account && (
                            <SelectItem value={value} className="text-xs">
                                {value}
                            </SelectItem>
                        )}
                        {accounts.map((a) => (
                            <SelectItem key={a.id} value={a.id} className="text-xs">
                                {a.id}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Button
                    variant="outline"
                    size="icon"
                    aria-label="Gestionar cuentas"
                    title="Gestionar cuentas"
                    onClick={() => setManaging(true)}
                >
                    <Settings />
                </Button>
                <AccountsDialog connector={whatsapp} open={managing} onOpenChange={setManaging} />
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground" role="status">
                <span
                    className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        TONE_DOT[account ? ACCOUNT_STATES[account.state].tone : 'danger']
                    )}
                    aria-hidden
                />
                {account
                    ? [ACCOUNT_STATES[account.state].label, account.phone, account.reason].filter(Boolean).join(' · ')
                    : 'Esta cuenta no existe: elige otra o vincúlala'}
            </div>
        </>
    );
}

export function WhatsAppGroupField({ id, value, config, onChange }: CustomFieldProps) {
    const { chats: groups, connected, error } = useChats(config, 'groups');
    // El grupo guardado se muestra aunque la lista no esté cargada o ya no pertenezca a la cuenta.
    const options =
        value && !groups.some((g) => g.jid === value)
            ? [{ jid: value, name: String(config.groupName || value) }, ...groups]
            : groups;

    return (
        <>
            <Select
                value={value}
                onValueChange={(groupId) =>
                    onChange({ groupId, groupName: options.find((g) => g.jid === groupId)?.name })
                }
            >
                <SelectTrigger id={id} className="w-full text-xs">
                    <SelectValue placeholder="Seleccionar grupo..." />
                </SelectTrigger>
                <SelectContent>
                    {options.length === 0 && (
                        <SelectItem value="none" disabled className="text-xs">
                            {connected ? 'No hay grupos' : 'Conecta la cuenta para ver sus grupos'}
                        </SelectItem>
                    )}
                    {options.map((g) => (
                        <SelectItem key={g.jid} value={g.jid} className="text-xs">
                            {g.name}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            {error}
        </>
    );
}

export function WhatsAppContactField({ id, value, config, onChange }: CustomFieldProps) {
    const { chats: contacts, connected, error } = useChats(config, 'contacts');
    const [open, setOpen] = useState(false);
    const matches = useMemo(() => {
        const q = value.toLowerCase();
        return contacts.filter((c) => c.name.toLowerCase().includes(q) || c.phone?.includes(q)).slice(0, 50);
    }, [contacts, value]);

    return (
        <div className="relative">
            <Input
                id={id}
                value={value}
                onChange={(e) => onChange({ phoneNumber: e.target.value })}
                onFocus={() => setOpen(true)}
                onBlur={() => setTimeout(() => setOpen(false), 200)}
                placeholder={connected ? 'Buscar contacto o escribir número...' : '+573001234567'}
                className="text-xs"
            />
            {open && matches.length > 0 && (
                <div className="absolute inset-x-0 top-full z-50 mt-1 max-h-[180px] overflow-y-auto rounded-md border bg-popover shadow-lg">
                    {matches.map((contact) => (
                        <button
                            key={contact.jid}
                            type="button"
                            className="w-full px-2.5 py-1.5 text-left transition-colors hover:bg-muted/80"
                            onMouseDown={(e) => {
                                e.preventDefault();
                                onChange({ phoneNumber: contact.phone });
                                setOpen(false);
                            }}
                        >
                            <div className="truncate text-xs">{contact.name}</div>
                            <div className="font-mono text-[11px] text-muted-foreground">{contact.phone}</div>
                        </button>
                    ))}
                </div>
            )}
            {error}
        </div>
    );
}
