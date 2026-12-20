import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ExternalLink, FileJson } from 'lucide-react';
import { api } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { readClientFile, type GoogleClient } from './client-file';

/** El asistente de Google para apps de uso propio, con las API de Workspace ya elegidas. */
const CREATE_APP =
    'https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=desktop&isAgent=true';

/** Pide la app de Google Cloud con la que Flux entra en las cuentas de la persona. */
export function ClientSetup({ onDone, onCancel }: { onDone: () => void; onCancel?: () => void }) {
    const saved = useUserStore((s) => s.google.clientId);
    const [client, setClient] = useState<GoogleClient>({ id: saved, secret: '' });
    const [busy, setBusy] = useState(false);
    const file = useRef<HTMLInputElement>(null);

    const save = async ({ id, secret }: GoogleClient) => {
        setBusy(true);
        try {
            await api.google.setup(id, secret);
            toast.success('Listo. Ya puedes conectar tu cuenta');
            onDone();
        } catch (e) {
            toast.error(errorMessage(e));
        } finally {
            setBusy(false);
        }
    };

    const pick = async (chosen: File | undefined) => {
        if (!chosen) return;
        try {
            const read = readClientFile(await chosen.text());
            setClient(read);
            await save(read);
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    return (
        <div className="flex flex-col gap-4">
            <p className="text-xs text-muted-foreground">
                Flux no tiene servidores: entra en tu cuenta con una app de Google que es tuya. Se crea una sola vez, es
                gratis y sirve para Gmail, Calendar, Sheets y Drive.
            </p>
            <ol className="flex flex-col gap-3 text-xs">
                <Step number={1} title="Crea tu app en Google Cloud">
                    <p className="text-muted-foreground">
                        Entra con la cuenta que vas a usar: una app de tipo Personal solo acepta a quien la creó.
                    </p>
                    <Button asChild variant="outline" size="sm" className="mt-1.5">
                        <a href={CREATE_APP} target="_blank" rel="noopener noreferrer">
                            <ExternalLink />
                            Abrir Google Cloud
                        </a>
                    </Button>
                </Step>
                <Step number={2} title="Descarga el cliente">
                    <p className="text-muted-foreground">
                        Al terminar, Google ofrece un archivo JSON con el ID y el secreto. Tiene que ser de tipo «App de
                        escritorio».
                    </p>
                </Step>
                <Step number={3} title="Tráelo a Flux">
                    <input
                        ref={file}
                        type="file"
                        accept=".json,application/json"
                        className="hidden"
                        onChange={(e) => {
                            pick(e.target.files?.[0]);
                            e.target.value = '';
                        }}
                    />
                    <Button size="sm" className="mt-1" disabled={busy} onClick={() => file.current?.click()}>
                        <FileJson />
                        Elegir el archivo
                    </Button>
                    <form
                        className="mt-3 grid gap-2"
                        onSubmit={(e) => {
                            e.preventDefault();
                            save(client);
                        }}
                    >
                        <p className="text-muted-foreground">O copia los dos datos:</p>
                        <Label htmlFor="google-client-id">ID de cliente</Label>
                        <Input
                            id="google-client-id"
                            value={client.id}
                            onChange={(e) => setClient({ ...client, id: e.target.value })}
                            placeholder="1234-abc.apps.googleusercontent.com"
                        />
                        <Label htmlFor="google-client-secret">Secreto del cliente</Label>
                        <Input
                            id="google-client-secret"
                            type="password"
                            autoComplete="off"
                            value={client.secret}
                            onChange={(e) => setClient({ ...client, secret: e.target.value })}
                            placeholder={saved ? 'El que ya está guardado' : 'GOCSPX-…'}
                        />
                        <div className="mt-1 flex gap-2">
                            <Button
                                type="submit"
                                variant="outline"
                                disabled={busy || !client.id.trim() || (!client.secret.trim() && !saved)}
                            >
                                Guardar
                            </Button>
                            {onCancel && (
                                <Button type="button" variant="ghost" onClick={onCancel}>
                                    Cancelar
                                </Button>
                            )}
                        </div>
                    </form>
                </Step>
            </ol>
        </div>
    );
}

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
    return (
        <li className="flex gap-2.5">
            <span className="grid size-5 shrink-0 place-items-center rounded-full border text-[11px]" aria-hidden>
                {number}
            </span>
            <div className="min-w-0 flex-1">
                <p className="font-medium">{title}</p>
                {children}
            </div>
        </li>
    );
}
