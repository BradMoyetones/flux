import { useState, type ReactNode } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@flux/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@flux/ui/dialog';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@flux/ui/tabs';

/** Lo que el túnel tiene que llevar a Flux: el puerto de `services/webhooks.rs`. */
const LOCAL = 'http://127.0.0.1:47800';

const copy = (text: string, what: string) =>
    navigator.clipboard
        .writeText(text)
        .then(() => toast.success(`${what} copiado`))
        .catch(() => toast.error('No se pudo copiar'));

/** La dirección pública de un webhook: la del túnel, sin barra final, más su ruta. */
export const publicAddress = (tunnel: string, token: string) => {
    const base = tunnel.trim().replace(/\/+$/, '');
    return /^https?:\/\/[^\s/]+$/i.test(base) ? `${base}/webhook/${token}` : '';
};

function Command({ children }: { children: string }) {
    return (
        <div className="flex items-center gap-1 rounded-md border bg-muted/40 py-1 pr-1 pl-2.5">
            <code className="min-w-0 flex-1 truncate font-mono text-xs">{children}</code>
            <Button variant="ghost" size="icon-sm" aria-label="Copiar" onClick={() => copy(children, 'Texto')}>
                <Copy />
            </Button>
        </div>
    );
}

function Step({ number, children }: { number: number; children: ReactNode }) {
    return (
        <li className="flex gap-2.5">
            <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[11px] font-medium">
                {number}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">{children}</div>
        </li>
    );
}

function Download({ href, children }: { href: string; children: ReactNode }) {
    return (
        <Button asChild variant="outline" size="sm" className="self-start">
            <a href={href} target="_blank" rel="noopener noreferrer">
                <ExternalLink />
                {children}
            </a>
        </Button>
    );
}

/**
 * Flux solo escucha en este equipo. Un túnel le da una dirección pública mientras está abierto:
 * https://ngrok.com/docs/getting-started/ y
 * https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/
 */
export function WebhookTunnel({
    token,
    open,
    onOpenChange,
}: {
    token: string;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    const [tunnel, setTunnel] = useState('');
    const address = publicAddress(tunnel, token);

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-h-[85vh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Recibir desde internet</DialogTitle>
                    <DialogDescription>
                        Flux solo escucha en este equipo. Un túnel le da una dirección pública mientras el túnel y Flux
                        estén abiertos; con el equipo apagado no llega nada.
                    </DialogDescription>
                </DialogHeader>

                <Tabs defaultValue="ngrok">
                    <TabsList className="w-full">
                        <TabsTrigger value="ngrok">ngrok · dirección fija</TabsTrigger>
                        <TabsTrigger value="cloudflare">Cloudflare · sin cuenta</TabsTrigger>
                    </TabsList>
                    <TabsContent value="ngrok">
                        <ol className="flex flex-col gap-3 pt-2 text-xs">
                            <Step number={1}>
                                <p>Instala ngrok y crea una cuenta gratis.</p>
                                <Download href="https://ngrok.com/download">Descargar ngrok</Download>
                            </Step>
                            <Step number={2}>
                                <p>Pon tu clave, la del panel de ngrok (Your Authtoken). Solo la primera vez.</p>
                                <Command>ngrok config add-authtoken TU_CLAVE</Command>
                            </Step>
                            <Step number={3}>
                                <p>Abre el túnel. Usa siempre la misma dirección, la que termina en ngrok-free.app.</p>
                                <Command>ngrok http 47800</Command>
                            </Step>
                        </ol>
                        <p className="pt-3 text-xs text-muted-foreground">Gratis hasta 20.000 peticiones al mes.</p>
                    </TabsContent>
                    <TabsContent value="cloudflare">
                        <ol className="flex flex-col gap-3 pt-2 text-xs">
                            <Step number={1}>
                                <p>Descarga cloudflared.</p>
                                <Download href="https://github.com/cloudflare/cloudflared/releases/latest">
                                    Descargar cloudflared
                                </Download>
                            </Step>
                            <Step number={2}>
                                <p>Abre el túnel y copia la dirección que termina en trycloudflare.com.</p>
                                <Command>{`cloudflared tunnel --url ${LOCAL}`}</Command>
                            </Step>
                        </ol>
                        <p className="pt-3 text-xs text-muted-foreground">
                            Para probar: la dirección cambia cada vez que lo abres y Cloudflare no garantiza que siga
                            funcionando.
                        </p>
                    </TabsContent>
                </Tabs>

                <div className="flex flex-col gap-1.5 border-t pt-3">
                    <Label htmlFor="webhook-tunnel" className="text-xs">
                        Pega la dirección del túnel
                    </Label>
                    <Input
                        id="webhook-tunnel"
                        placeholder="https://ejemplo.ngrok-free.app"
                        value={tunnel}
                        onChange={(e) => setTunnel(e.target.value)}
                    />
                    {address ? (
                        <Command>{address}</Command>
                    ) : (
                        <p className="text-xs text-muted-foreground">
                            {tunnel.trim()
                                ? 'Pega solo el principio, como https://ejemplo.ngrok-free.app'
                                : 'Y aquí aparece la dirección de este webhook para dársela a quien envía.'}
                        </p>
                    )}
                    <p className="text-xs text-muted-foreground">
                        Quien la conozca puede lanzar el flujo. Si se filtra, pide otra dirección en el nodo.
                    </p>
                </div>
            </DialogContent>
        </Dialog>
    );
}
