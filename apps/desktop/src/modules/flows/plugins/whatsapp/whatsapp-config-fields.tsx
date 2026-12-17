import { useState, useEffect, useMemo } from 'react';
import { Input } from '@flux/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { Separator } from '@flux/ui/separator';
import { Textarea } from '@flux/ui/textarea';
import { Button } from '@flux/ui/button';
import { Switch } from '@flux/ui/switch';
import { Label } from '@flux/ui/label';
import { Settings } from 'lucide-react';
import { api, type WhatsAppChat } from '@flux/api';
import { cn } from 'cn';
import { AccountsDialog } from '@/modules/whatsapp/accounts-dialog';
import { ACCOUNT_STATES, TONE_DOT, useWhatsAppAccounts } from '@/modules/whatsapp/use-whatsapp-accounts';
import { errorMessage } from '@/shared/utils/error-message';
import { FieldGroup } from '../../ui/components/node-config-panel';
import { ACTION_LABELS, OFFERED_ACTIONS } from './actions';

export function WhatsAppConfigFields({ config, update, onChange }: {
    config: Record<string, any>;
    update: (key: string, value: any) => void;
    onChange: (config: Record<string, any>) => void;
}) {
    const action: string = config.action || 'send_message';
    const accountId: string = config.sessionId || 'default';
    const sendToGroup: boolean = config.sendToGroup || false;
    const isSend = action === 'send_message' || action === 'send_media';

    const accounts = useWhatsAppAccounts();
    const account = accounts.find((a) => a.id === accountId);
    const isConnected = account?.state === 'connected';

    const [contacts, setContacts] = useState<WhatsAppChat[]>([]);
    const [groups, setGroups] = useState<WhatsAppChat[]>([]);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [showContactList, setShowContactList] = useState(false);

    useEffect(() => {
        setContacts([]);
        setGroups([]);
        setLoadError(null);
        if (!isConnected) return;
        let current = true;
        const load = (request: Promise<WhatsAppChat[]>, apply: (chats: WhatsAppChat[]) => void) =>
            request.then((chats) => current && apply(chats)).catch((e) => current && setLoadError(errorMessage(e)));
        load(api.whatsapp.contacts(accountId), setContacts);
        load(api.whatsapp.groups(accountId), setGroups);
        return () => {
            current = false;
        };
    }, [accountId, isConnected]);

    const phone: string = config.phoneNumber || '';
    const matches = useMemo(() => {
        const q = phone.toLowerCase();
        return contacts.filter((c) => c.name.toLowerCase().includes(q) || c.phone?.includes(q)).slice(0, 50);
    }, [contacts, phone]);

    // El grupo guardado se muestra aunque la lista no esté cargada o ya no pertenezca a la cuenta.
    const groupOptions = config.groupId && !groups.some((g) => g.jid === config.groupId)
        ? [{ jid: config.groupId, name: config.groupName || config.groupId }, ...groups]
        : groups;

    return (
        <div className="flex flex-col gap-3">
            <FieldGroup label="Cuenta de WhatsApp">
                <div className="flex gap-1.5">
                    <Select value={accountId} onValueChange={(v) => update('sessionId', v)}>
                        <SelectTrigger className="h-8 text-xs flex-1">
                            <SelectValue placeholder="Seleccionar cuenta" />
                        </SelectTrigger>
                        <SelectContent>
                            {!account && <SelectItem value={accountId} className="text-xs">{accountId}</SelectItem>}
                            {accounts.map((a) => (
                                <SelectItem key={a.id} value={a.id} className="text-xs">{a.id}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <AccountsDialog>
                        <Button variant="outline" size="icon" className="h-8 w-8 shrink-0" title="Gestionar cuentas">
                            <Settings className="w-3.5 h-3.5" />
                        </Button>
                    </AccountsDialog>
                </div>
                <div className="flex items-center gap-1.5 mt-1 text-[10px] text-muted-foreground" role="status">
                    <span className={cn('size-1.5 shrink-0 rounded-full', TONE_DOT[account ? ACCOUNT_STATES[account.state].tone : 'danger'])} aria-hidden />
                    {account
                        ? [ACCOUNT_STATES[account.state].label, account.phone, account.reason].filter(Boolean).join(' · ')
                        : 'Esta cuenta no existe: elige otra o vincúlala'}
                </div>
                {loadError && <p className="text-[10px] text-destructive mt-1">{loadError}</p>}
            </FieldGroup>

            <Separator />

            <FieldGroup label="Acción">
                <Select value={action} onValueChange={(v) => update('action', v)}>
                    <SelectTrigger className="h-8 text-xs">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {/* Una acción que ya no se ofrece sigue visible en los nodos que la usan. */}
                        {[...OFFERED_ACTIONS, ...(OFFERED_ACTIONS.includes(action) ? [] : [action])].map((a) => (
                            <SelectItem key={a} value={a} className="text-xs">{ACTION_LABELS[a] ?? `${a} (ya no disponible)`}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </FieldGroup>

            {isSend && (
                <div className="flex items-center gap-2 mb-1">
                    <Switch id="wa-send-to-group" checked={sendToGroup} onCheckedChange={(v) => update('sendToGroup', v)} />
                    <Label htmlFor="wa-send-to-group" className="text-xs font-medium">Enviar a un grupo</Label>
                </div>
            )}

            {isSend && sendToGroup && (
                <FieldGroup label="Grupo de destino">
                    <Select
                        value={config.groupId || ''}
                        onValueChange={(v) => onChange({ ...config, groupId: v, groupName: groupOptions.find((g) => g.jid === v)?.name })}
                    >
                        <SelectTrigger className="h-8 text-xs">
                            <SelectValue placeholder="Seleccionar grupo..." />
                        </SelectTrigger>
                        <SelectContent>
                            {groupOptions.length === 0 && (
                                <SelectItem value="none" disabled className="text-xs">
                                    {isConnected ? 'No hay grupos' : 'Conecta la cuenta para ver sus grupos'}
                                </SelectItem>
                            )}
                            {groupOptions.map((g) => (
                                <SelectItem key={g.jid} value={g.jid} className="text-xs">{g.name}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </FieldGroup>
            )}

            {isSend && !sendToGroup && (
                <FieldGroup label="Número de teléfono">
                    <div className="relative">
                        <Input
                            value={phone}
                            onChange={(e) => update('phoneNumber', e.target.value)}
                            onFocus={() => setShowContactList(true)}
                            onBlur={() => setTimeout(() => setShowContactList(false), 200)}
                            placeholder={isConnected ? 'Buscar contacto o escribir número...' : '+573001234567'}
                            className="h-8 text-xs"
                        />
                        {showContactList && matches.length > 0 && (
                            <div className="absolute top-full left-0 right-0 z-50 mt-1 rounded-md border bg-popover shadow-lg max-h-[180px] overflow-y-auto">
                                {matches.map((contact) => (
                                    <button
                                        key={contact.jid}
                                        type="button"
                                        className="w-full px-2.5 py-1.5 hover:bg-muted/80 text-left transition-colors"
                                        onMouseDown={(e) => {
                                            e.preventDefault();
                                            update('phoneNumber', contact.phone);
                                            setShowContactList(false);
                                        }}
                                    >
                                        <div className="text-xs truncate">{contact.name}</div>
                                        <div className="text-[10px] text-muted-foreground font-mono">{contact.phone}</div>
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                        Con el código de país. También admite variables: {'{{nodo.data.body.phone}}'}
                    </p>
                </FieldGroup>
            )}

            {action === 'send_message' && (
                <FieldGroup label="Mensaje">
                    <Textarea
                        value={config.message || ''}
                        onChange={(e) => update('message', e.target.value)}
                        placeholder={'{{global.timeEmoji}} Hola {{http1.data.body.user}}'}
                        className="text-xs min-h-[80px]"
                    />
                    <p className="text-[10px] text-muted-foreground mt-0.5">
                        Usa {'{{ }}'} para inyectar datos de nodos previos o variables globales.
                    </p>
                </FieldGroup>
            )}

            {action === 'send_media' && (
                <>
                    <FieldGroup label="Ruta del archivo">
                        <Input
                            value={config.mediaPath || ''}
                            onChange={(e) => update('mediaPath', e.target.value)}
                            placeholder="/ruta/al/archivo.pdf"
                            className="h-8 text-xs"
                        />
                    </FieldGroup>
                    <FieldGroup label="Texto que acompaña al archivo">
                        <Input
                            value={config.mediaCaption || ''}
                            onChange={(e) => update('mediaCaption', e.target.value)}
                            className="h-8 text-xs"
                        />
                    </FieldGroup>
                </>
            )}
        </div>
    );
}
