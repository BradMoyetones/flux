import { useEffect, useMemo, useState } from 'react';
import { api, type WhatsAppChat } from '@flux/api';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { useWhatsAppAccounts } from '@/modules/whatsapp/use-whatsapp-accounts';
import { errorMessage } from '@/shared/utils/error-message';
import type { CustomFieldProps } from './config-form';
import { ExpressionInput } from './expression/expression-field';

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
        <div className="relative" onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 200)}>
            <ExpressionInput
                id={id}
                value={value}
                onChange={(phoneNumber) => onChange({ phoneNumber })}
                placeholder={connected ? 'Buscar contacto o escribir número...' : '+573001234567'}
                label="Teléfono o contacto"
                className="font-sans"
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
