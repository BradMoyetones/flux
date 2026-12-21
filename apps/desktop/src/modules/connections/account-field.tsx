import { useState } from 'react';
import { Settings } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@flux/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { AccountsDialog } from './accounts-dialog';
import { isLost, TONE_DOT, wordsFor, type Connector } from './connector';

/** Elige en un nodo con qué cuenta trabaja, y las gestiona sin salir del flujo. */
export function AccountField({
    connector,
    id,
    value,
    onChange,
}: {
    connector: Connector;
    id: string;
    value: string;
    onChange: (account: string) => void;
}) {
    const accounts = connector.useAccounts();
    const account = accounts.find((a) => a.id === value);
    const [managing, setManaging] = useState(false);
    const words = wordsFor(connector.noun);
    const manage = accounts.length ? `Gestionar ${words.many}` : words.connect;

    return (
        <>
            <div className="flex gap-1.5">
                <Select value={value} onValueChange={onChange}>
                    <SelectTrigger
                        id={id}
                        aria-invalid={isLost(connector, accounts, value) || undefined}
                        className="min-w-0 flex-1 text-xs"
                    >
                        <SelectValue placeholder={accounts.length ? words.choose : words.none} />
                    </SelectTrigger>
                    <SelectContent>
                        {value && !account && (
                            <SelectItem value={value} className="text-xs">
                                {value}
                            </SelectItem>
                        )}
                        {accounts.map((a) => (
                            <SelectItem key={a.id} value={a.id} className="text-xs">
                                {a.id}
                            </SelectItem>
                        ))}
                        {!value && !accounts.length && (
                            <SelectItem value="none" disabled className="text-xs">
                                {words.connect} con el botón de al lado
                            </SelectItem>
                        )}
                    </SelectContent>
                </Select>
                <Button
                    variant="outline"
                    size="icon"
                    aria-label={manage}
                    title={manage}
                    onClick={() => setManaging(true)}
                >
                    <Settings />
                </Button>
                <AccountsDialog connector={connector} open={managing} onOpenChange={setManaging} />
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground" role="status">
                <span
                    className={cn('size-1.5 shrink-0 rounded-full', TONE_DOT[account?.tone ?? 'danger'])}
                    aria-hidden
                />
                {account
                    ? [account.status, account.detail].filter(Boolean).join(' · ')
                    : value
                      ? words.missing
                      : words.pick(connector.name)}
            </div>
        </>
    );
}
