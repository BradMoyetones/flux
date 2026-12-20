import { useState } from 'react';
import { Copy, Globe, RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Tip } from '@/components/tip';
import { confirmAction } from '@/components/confirm-dialog';
import type { CustomFieldProps } from './config-form';
import { WebhookTunnel } from './webhook-tunnel';

/** Como `address` en `services/webhooks.rs`. */
export const webhookAddress = (token: string) => `http://127.0.0.1:47800/webhook/${token}`;

/** Larga y al azar: quien la conoce puede lanzar el flujo. */
export const newToken = () => crypto.randomUUID();

/** La dirección de un webhook: se copia, o se cambia por otra si se filtró. */
export function WebhookField({ id, value, onChange }: CustomFieldProps) {
    const [outside, setOutside] = useState(false);
    const copy = () =>
        navigator.clipboard
            .writeText(webhookAddress(value))
            .then(() => toast.success('Dirección copiada'))
            .catch(() => toast.error('No se pudo copiar'));

    const renew = async () => {
        const ok =
            !value ||
            (await confirmAction({
                title: 'Cambiar la dirección',
                message: 'La de ahora deja de funcionar: tendrás que poner la nueva en los programas que la usan.',
                action: 'Cambiar',
            }));
        if (ok) onChange({ token: newToken() });
    };

    return (
        <div className="flex flex-col items-start gap-1">
            <div className="flex w-full gap-1">
                <Input
                    id={id}
                    readOnly
                    value={value ? webhookAddress(value) : ''}
                    placeholder="Sin dirección"
                    className="min-w-0 flex-1 font-mono md:text-xs"
                    onFocus={(e) => e.target.select()}
                />
                {value && (
                    <Tip text="Copiar la dirección">
                        <Button variant="outline" size="icon" aria-label="Copiar la dirección" onClick={copy}>
                            <Copy />
                        </Button>
                    </Tip>
                )}
                <Tip text={value ? 'Otra dirección' : 'Crear una dirección'}>
                    <Button
                        variant="outline"
                        size="icon"
                        aria-label={value ? 'Otra dirección' : 'Crear una dirección'}
                        onClick={renew}
                    >
                        <RefreshCw />
                    </Button>
                </Tip>
            </div>
            {value && (
                <>
                    <Button variant="link" size="sm" className="h-auto px-0 text-xs" onClick={() => setOutside(true)}>
                        <Globe />
                        Recibir desde internet
                    </Button>
                    <WebhookTunnel token={value} open={outside} onOpenChange={setOutside} />
                </>
            )}
        </div>
    );
}
