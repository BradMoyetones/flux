import { useId, useState, type ComponentProps, type FormEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { ChevronRight, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { api, type NewOauthAccess, type OauthAccess, type OauthFlow } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@flux/ui/input-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { Spinner } from '@flux/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { confirmAction } from '@/components/confirm-dialog';
import { CopyButton } from '@/components/copy-button';
import { TONE_DOT, whoUses } from '@/modules/connections/connector';
import { Field } from '@/modules/connections/field';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { connect, reconnect, useWaiting } from './connect';

const EMPTY: NewOauthAccess = {
    name: '',
    flow: 'user',
    authUrl: '',
    tokenUrl: '',
    refreshUrl: '',
    clientId: '',
    scope: '',
    send: 'header',
    localhost: false,
    port: 8917,
    extra: '',
    renews: false,
    expired: false,
    secret: '',
    editing: false,
};

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url);

const stateOf = ({ flow, renews, expired }: OauthAccess) =>
    expired
        ? 'Ya no da permiso: conéctalo de nuevo'
        : `${flow === 'user' ? 'Con tu cuenta' : 'De servidor a servidor'} · ${renews ? 'se renueva solo' : 'no se renueva solo'}`;

/** Conectar, cambiar y quitar accesos de OAuth 2.0. */
export function Accesses() {
    const accesses = useUserStore((s) => s.oauth);
    const waiting = useWaiting((s) => s.flow);
    const [form, setForm] = useState<NewOauthAccess | null>(null);
    const editing = !waiting && form?.editing ? form.name : null;

    const submit = async (access: NewOauthAccess) => {
        // Si no se conecta, lo escrito sigue ahí.
        setForm(access);
        if (await connect(access)) setForm(null);
    };

    const remove = async ({ name }: OauthAccess) => {
        const users = await api.nodes.connectorUsers('oauth2').catch(() => []);
        const ok = await confirmAction({
            title: `Quitar «${name}»`,
            message: `Flux borra su secreto y su permiso de este equipo. ${whoUses(users, name, true)}`.trim(),
            action: 'Quitar',
        });
        if (ok) await api.oauth.remove(name).catch((e) => toast.error(errorMessage(e)));
    };

    return (
        <div className="flex flex-col gap-3">
            {accesses
                .filter((access) => access.name !== editing)
                .map((access) => (
                    <article key={access.name} className="flex items-center gap-3 rounded-lg border bg-card p-3">
                        <span
                            className={cn(
                                'size-2 shrink-0 rounded-full',
                                TONE_DOT[access.expired ? 'danger' : 'success']
                            )}
                            aria-hidden
                        />
                        <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{access.name}</p>
                            <p className="truncate text-xs text-muted-foreground" title={access.tokenUrl}>
                                {stateOf(access)} · {hostOf(access.tokenUrl)}
                            </p>
                        </div>
                        {access.expired && (
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={waiting !== null}
                                onClick={() => reconnect(access.name)}
                            >
                                <RotateCcw />
                                Conectar de nuevo
                            </Button>
                        )}
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Editar ${access.name}`}
                            title="Editar"
                            disabled={waiting !== null}
                            onClick={() => setForm({ ...access, secret: '', editing: true })}
                        >
                            <Pencil />
                        </Button>
                        <Button
                            variant="destructive"
                            size="icon-sm"
                            aria-label={`Quitar ${access.name}`}
                            title="Quitar"
                            disabled={waiting !== null}
                            onClick={() => remove(access)}
                        >
                            <Trash2 />
                        </Button>
                    </article>
                ))}

            {waiting ? (
                <div className="flex items-center gap-3 rounded-lg border border-dashed p-3" role="status">
                    <Spinner />
                    <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                        {waiting === 'user'
                            ? 'Entra y acepta en el navegador. Flux espera hasta cinco minutos.'
                            : 'Pidiendo el primer token…'}
                    </p>
                    <Button variant="outline" size="sm" onClick={() => api.oauth.cancel()}>
                        Cancelar
                    </Button>
                </div>
            ) : form || !accesses.length ? (
                <AccessForm
                    key={editing}
                    initial={form ?? EMPTY}
                    onSubmit={submit}
                    onCancel={accesses.length ? () => setForm(null) : undefined}
                />
            ) : (
                <Button variant="outline" className="self-start" onClick={() => setForm(EMPTY)}>
                    <Plus />
                    Conectar un acceso
                </Button>
            )}
        </div>
    );
}

type TextKey = 'name' | 'scope' | 'authUrl' | 'tokenUrl' | 'refreshUrl' | 'clientId' | 'secret' | 'extra';

/** Lo que aclara el nombre de un campo. */
const withAside = (label: string, aside: string) => (
    <>
        {label} <span className="font-normal text-muted-foreground">({aside})</span>
    </>
);

const NOTE = 'text-xs text-muted-foreground';
const PAIR = 'grid gap-3 sm:grid-cols-2';

function AccessForm({
    initial,
    onSubmit,
    onCancel,
}: {
    initial: NewOauthAccess;
    onSubmit: (access: NewOauthAccess) => void;
    onCancel?: () => void;
}) {
    const [form, setForm] = useState(initial);
    const [more, setMore] = useState(false);
    const id = useId();
    const patch = (change: Partial<NewOauthAccess>) => setForm({ ...form, ...change });
    const user = form.flow === 'user';
    const back = `http://${form.localhost ? 'localhost' : '127.0.0.1'}:${form.port}/callback`;

    const text = (key: TextKey, label: ReactNode, props?: ComponentProps<typeof Input>) => (
        <Field id={id + key} label={label}>
            <Input
                id={id + key}
                spellCheck={false}
                autoComplete="off"
                value={form[key]}
                onChange={(e) => patch({ [key]: e.target.value })}
                {...props}
            />
        </Field>
    );

    const submit = (e: FormEvent) => {
        e.preventDefault();
        onSubmit(form);
    };

    return (
        <form onSubmit={submit} className="flex flex-col gap-3 rounded-lg border border-dashed p-3">
            <Tabs value={form.flow} onValueChange={(flow) => patch({ flow: flow as OauthFlow })}>
                <TabsList className="w-full">
                    <TabsTrigger value="user">Con tu cuenta</TabsTrigger>
                    <TabsTrigger value="server">De servidor a servidor</TabsTrigger>
                </TabsList>
            </Tabs>
            <p className={NOTE}>
                {user
                    ? 'Entras en el navegador y das permiso una vez.'
                    : 'El servicio reconoce a tu app, sin que nadie entre. Sirve para API de empresa.'}
            </p>
            <div className={PAIR}>
                {text('name', 'Nombre', {
                    required: true,
                    maxLength: 60,
                    placeholder: 'CRM',
                    // Los nodos lo eligen por su nombre: con otro, dejarían de encontrarlo.
                    disabled: form.editing,
                })}
                {text('scope', withAside('Permisos', 'scopes, opcional'), {
                    placeholder: 'pedidos.leer clientes.leer',
                })}
            </div>
            {user &&
                text('authUrl', 'Página para dar permiso', {
                    required: true,
                    type: 'url',
                    placeholder: 'https://servicio.com/oauth/authorize',
                })}
            {text('tokenUrl', 'Dirección del token', {
                required: true,
                type: 'url',
                placeholder: 'https://servicio.com/oauth/token',
            })}
            <div className={PAIR}>
                {text('clientId', 'ID de cliente', { required: true })}
                {text('secret', user ? withAside('Secreto', 'si te dieron uno') : 'Secreto', {
                    type: 'password',
                    required: !user && !form.editing,
                    placeholder: form.editing ? 'El guardado' : undefined,
                })}
            </div>
            {user && (
                <div className="flex flex-col gap-1.5">
                    <Field id={`${id}back`} label="Dirección de vuelta">
                        <InputGroup>
                            <InputGroupInput id={`${id}back`} readOnly value={back} className="font-mono md:text-xs" />
                            <InputGroupAddon align="inline-end">
                                <CopyButton text={() => back} label="Copiar la dirección de vuelta" />
                            </InputGroupAddon>
                        </InputGroup>
                    </Field>
                    <p className={NOTE}>Regístrala así en el servicio, donde pide «redirect URI» o «callback URL».</p>
                </div>
            )}
            <Button
                type="button"
                variant="ghost"
                size="xs"
                className="-ml-2 self-start"
                aria-expanded={more}
                onClick={() => setMore(!more)}
            >
                <ChevronRight className={cn('transition-transform', more && 'rotate-90')} />
                Más opciones
            </Button>
            {more && (
                <>
                    <Field id={`${id}send`} label="Enviar el ID y el secreto">
                        <Select
                            value={form.send}
                            onValueChange={(send) => patch({ send: send as OauthAccess['send'] })}
                        >
                            <SelectTrigger id={`${id}send`} className="w-full">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="header">En una cabecera (Basic)</SelectItem>
                                <SelectItem value="body">En el cuerpo</SelectItem>
                            </SelectContent>
                        </Select>
                    </Field>
                    {user && (
                        <>
                            <div className={PAIR}>
                                <Field id={`${id}host`} label="Vuelve a">
                                    <Select
                                        value={form.localhost ? 'localhost' : '127.0.0.1'}
                                        onValueChange={(host) => patch({ localhost: host === 'localhost' })}
                                    >
                                        <SelectTrigger id={`${id}host`} className="w-full">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="127.0.0.1">127.0.0.1</SelectItem>
                                            <SelectItem value="localhost">localhost</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </Field>
                                <Field id={`${id}port`} label="Puerto">
                                    <Input
                                        id={`${id}port`}
                                        type="number"
                                        required
                                        min={1024}
                                        max={65535}
                                        value={form.port || ''}
                                        onChange={(e) => patch({ port: Number(e.target.value) })}
                                    />
                                </Field>
                            </div>
                            {text('refreshUrl', withAside('Dirección para renovar', 'si es otra'), {
                                type: 'url',
                                placeholder: 'La misma del token',
                            })}
                        </>
                    )}
                    {text('extra', 'Parámetros de más', { placeholder: 'audience=https://api.servicio.com' })}
                    <p className={cn(NOTE, '-mt-1.5')}>
                        Los que pida el servicio, como <code>audience</code> o <code>resource</code>, separados por{' '}
                        <code>&amp;</code>.
                    </p>
                </>
            )}
            <div className="flex items-center gap-2">
                <p className={cn(NOTE, 'flex-1')}>El secreto y los permisos se guardan en el llavero del sistema.</p>
                {onCancel && (
                    <Button type="button" variant="ghost" onClick={onCancel}>
                        Cancelar
                    </Button>
                )}
                <Button type="submit">{form.editing ? 'Guardar y conectar' : 'Conectar'}</Button>
            </div>
        </form>
    );
}
