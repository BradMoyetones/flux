import { useEffect, useState } from 'react';
import { Check, ExternalLink, Eye, EyeOff, KeyRound, RefreshCw, Server, TriangleAlert } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import type { AiConfig, AiProvider } from '@flux/api';
import { Badge } from '@flux/ui/badge';
import { Button } from '@flux/ui/button';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@flux/ui/input-group';
import { Spinner } from '@flux/ui/spinner';
import { confirmAction } from '@/components/confirm-dialog';
import { checkConnection } from '@/modules/ai/core/model';
import { MODES } from '@/modules/ai/core/permissions';
import { chosenModel, LOCAL_SERVERS, PROVIDERS, providerInfo } from '@/modules/ai/core/providers';
import { isReady, useKeysStore } from '@/modules/ai/stores/keys-store';
import { loadModels } from '@/modules/ai/stores/models-store';
import { ModelPicker } from '@/modules/ai/ui/components/model-picker';
import { ProviderLogo } from '@/modules/ai/ui/components/provider-logo';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { shortcutText } from '@/shared/shortcuts';
import { isMac } from '@/shared/utils/platform';
import { SectionCard } from '../../components/controls';

export function AiSection() {
    const ai = useUserStore((s) => s.ai);
    const update = useUserStore((s) => s.updateAiConfig);
    const { loaded, load } = useKeysStore();

    useEffect(() => {
        if (!loaded) load().catch((e) => toast.error('No se pudo leer el llavero', { description: errorMessage(e) }));
    }, [loaded, load]);

    return (
        <>
            <SectionCard
                title="Proveedor"
                description="Con qué modelo trabaja el asistente. Cada clave se guarda en el llavero del sistema y el uso lo pagas tú."
            >
                <ProviderChoice value={ai.provider} onChange={(provider) => update({ provider })} />
                <div className="mt-3 grid gap-3 border-t pt-3">
                    {ai.provider === 'local' ? (
                        <LocalServer ai={ai} />
                    ) : ai.provider === 'claudeCode' ? (
                        <ClaudeCodeField />
                    ) : (
                        <KeyField provider={ai.provider} />
                    )}
                    <ModelRow ai={ai} />
                </div>
            </SectionCard>
            <SectionCard
                title="Permisos"
                description={`Qué puede hacer el asistente sin preguntarte. También se cambia en el chat, con ${shortcutText('assistantMode')}. Leer el flujo y sus resultados nunca pide permiso.`}
            >
                <div role="radiogroup" aria-label="Permisos" className="grid gap-2 sm:grid-cols-3">
                    {MODES.map(({ id, label, description }) => (
                        <button
                            key={id}
                            type="button"
                            role="radio"
                            aria-checked={ai.mode === id}
                            onClick={() => update({ mode: id })}
                            className={choice(ai.mode === id)}
                        >
                            <span className="font-medium">{label}</span>
                            <span className="text-xs text-muted-foreground">{description}</span>
                        </button>
                    ))}
                </div>
            </SectionCard>
            <SectionCard title="Privacidad">
                <p className="text-xs text-muted-foreground">
                    El asistente envía al proveedor lo que lee para ayudarte: tus flujos, los resultados de sus
                    ejecuciones, la consola, los ajustes y los nombres de tus conexiones. De tus contactos de WhatsApp,
                    solo los que busque. Nunca el valor de las variables secretas: solo su nombre.
                </p>
            </SectionCard>
        </>
    );
}

const choice = (chosen: boolean) =>
    cn(
        'flex flex-col gap-1.5 rounded-lg border bg-background p-3 text-left outline-none transition-colors hover:border-muted-foreground/40 focus-visible:ring-2 focus-visible:ring-ring/50',
        chosen && 'border-primary bg-primary/5 hover:border-primary'
    );

function ProviderChoice({ value, onChange }: { value: AiProvider; onChange: (provider: AiProvider) => void }) {
    const keys = useKeysStore();
    return (
        <div role="radiogroup" aria-label="Proveedor" className="grid grid-cols-2 gap-2">
            {PROVIDERS.map((p) => (
                <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={value === p.id}
                    onClick={() => onChange(p.id)}
                    className={choice(value === p.id)}
                >
                    <span className="flex items-center gap-2">
                        <ProviderLogo provider={p.id} className="size-5" />
                        <span className="font-medium">{p.label}</span>
                        <ProviderState
                            chosen={value === p.id}
                            ready={isReady(p.id, keys)}
                            local={p.id === 'local'}
                            recommended={p.recommended}
                        />
                    </span>
                    <span className="text-xs text-muted-foreground">{p.description}</span>
                </button>
            ))}
        </div>
    );
}

/** Uno solo por tarjeta: el que se usa, si ya tiene clave o, si no, si es el recomendado. */
function ProviderState({
    chosen,
    ready,
    local,
    recommended,
}: {
    chosen: boolean;
    ready: boolean;
    local: boolean;
    recommended?: boolean;
}) {
    if (chosen && ready) return <Badge className="ml-auto h-5 px-1.5 text-[11px]">En uso</Badge>;
    // De un servidor en tu equipo no se sabe si está encendido hasta que se usa.
    if (ready && !local) {
        return (
            <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                <Check className="size-3.5 text-success" />
                Listo
            </span>
        );
    }
    if (recommended) {
        return (
            <Badge variant="outline" className="ml-auto h-5 px-1.5 text-[11px]">
                Recomendado
            </Badge>
        );
    }
    return null;
}

const keychainName = () => (isMac() ? 'el Llavero de macOS' : 'el llavero del sistema');

function KeyField({ provider }: { provider: AiProvider }) {
    const { keys, save, remove } = useKeysStore();
    const info = providerInfo(provider);
    const saved = keys.includes(provider);
    const [editing, setEditing] = useState(false);
    const [value, setValue] = useState('');
    const [visible, setVisible] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        setEditing(false);
        setValue('');
    }, [provider]);

    const submit = async () => {
        if (!value.trim()) return;
        setBusy(true);
        try {
            await save(provider, value);
            setValue('');
            setEditing(false);
            loadModels(useUserStore.getState().ai);
            toast.success(`Clave de ${info.label} guardada`);
        } catch (e) {
            toast.error('No se pudo guardar la clave', { description: errorMessage(e) });
        } finally {
            setBusy(false);
        }
    };

    const forget = async () => {
        const ok = await confirmAction({
            title: `Quitar la clave de ${info.label}`,
            message: 'El asistente dejará de funcionar con este proveedor hasta que pongas otra.',
            action: 'Quitar',
        });
        if (ok) await remove(provider).catch((e) => toast.error(errorMessage(e)));
    };

    return (
        <div className="grid gap-1.5">
            <div className="flex items-center justify-between text-xs">
                <span className="font-medium">Clave de API</span>
                {info.keyUrl && (
                    <a
                        target="_blank"
                        rel="noopener noreferrer"
                        href={info.keyUrl}
                        className="flex items-center gap-1 text-primary hover:underline"
                    >
                        Crear una clave
                        <ExternalLink className="size-3" />
                    </a>
                )}
            </div>
            {saved && !editing ? (
                <div className="flex items-center gap-2">
                    <p className="flex flex-1 items-center gap-1.5 text-xs text-muted-foreground">
                        <KeyRound className="size-3.5" />
                        Guardada en {keychainName()}. Flux solo la envía a {info.label}.
                    </p>
                    <Button variant="outline" size="xs" onClick={() => setEditing(true)}>
                        Cambiar
                    </Button>
                    <Button variant="destructive" size="xs" onClick={forget}>
                        Quitar
                    </Button>
                </div>
            ) : (
                <form
                    className="flex gap-2"
                    onSubmit={(e) => {
                        e.preventDefault();
                        submit();
                    }}
                >
                    <InputGroup>
                        <InputGroupAddon>
                            <KeyRound className="size-3.5" />
                        </InputGroupAddon>
                        <InputGroupInput
                            autoFocus={editing}
                            type={visible ? 'text' : 'password'}
                            value={value}
                            onChange={(e) => setValue(e.target.value)}
                            placeholder={info.keyPlaceholder}
                            aria-label={`Clave de API de ${info.label}`}
                            autoComplete="off"
                            spellCheck={false}
                        />
                        <InputGroupAddon align="inline-end">
                            <InputGroupButton
                                size="icon-xs"
                                aria-label={visible ? 'Ocultar' : 'Mostrar'}
                                onClick={() => setVisible(!visible)}
                            >
                                {visible ? <EyeOff /> : <Eye />}
                            </InputGroupButton>
                        </InputGroupAddon>
                    </InputGroup>
                    <Button type="submit" size="sm" disabled={!value.trim() || busy}>
                        {busy && <Spinner />}
                        Guardar
                    </Button>
                    {editing && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
                            Cancelar
                        </Button>
                    )}
                </form>
            )}
        </div>
    );
}

const CLAUDE_CODE_SETUP = 'https://code.claude.com/docs/en/setup';

/** Claude Code no lleva clave: se usa la sesión que tenga iniciada en este equipo. */
function ClaudeCodeField() {
    const status = useKeysStore((s) => s.claudeCode);
    const check = useKeysStore((s) => s.checkClaudeCode);
    const [busy, setBusy] = useState(false);

    const recheck = async () => {
        setBusy(true);
        try {
            if ((await check()).loggedIn) loadModels(useUserStore.getState().ai);
        } catch (e) {
            toast.error('No se pudo comprobar Claude Code', { description: errorMessage(e) });
        } finally {
            setBusy(false);
        }
    };

    const version = status?.version ? `Claude Code ${status.version}` : 'Claude Code';
    const plan = status?.subscription ? ` ${status.subscription[0].toUpperCase()}${status.subscription.slice(1)}` : '';
    const message = !status ? (
        'Comprobando Claude Code…'
    ) : !status.installed ? (
        <>
            No encontramos Claude Code en este equipo.{' '}
            <a
                target="_blank"
                rel="noopener noreferrer"
                href={CLAUDE_CODE_SETUP}
                className="text-primary hover:underline"
            >
                Cómo instalarlo
            </a>
        </>
    ) : !status.loggedIn ? (
        <>
            {version} está instalado, pero sin sesión. En una terminal, ejecuta{' '}
            <code className="font-mono">claude auth login</code> y vuelve a comprobar.
        </>
    ) : status.authMethod === 'claude.ai' ? (
        `${version} · sesión iniciada con tu plan${plan}.`
    ) : (
        `${version} usa una clave de la API, no tu suscripción: el uso se cobra a esa cuenta.`
    );
    const ok = status?.loggedIn && status.authMethod === 'claude.ai';

    return (
        <div className="grid gap-1.5">
            <span className="text-xs font-medium">Sesión</span>
            <div className="flex items-center gap-2">
                <p
                    className={cn(
                        'flex flex-1 items-start gap-1.5 text-xs text-pretty',
                        ok ? 'text-foreground' : 'text-muted-foreground'
                    )}
                >
                    {!status ? (
                        <Spinner className="mt-px size-3.5" />
                    ) : ok ? (
                        <Check className="mt-px size-3.5 shrink-0 text-success" />
                    ) : (
                        <TriangleAlert className="mt-px size-3.5 shrink-0 text-warning" />
                    )}
                    <span>{message}</span>
                </p>
                <Button variant="outline" size="xs" disabled={busy || !status} onClick={recheck}>
                    {busy ? <Spinner /> : <RefreshCw />}
                    Comprobar otra vez
                </Button>
            </div>
        </div>
    );
}

function LocalServer({ ai }: { ai: AiConfig }) {
    const update = useUserStore((s) => s.updateAiConfig);
    const [value, setValue] = useState(ai.localUrl);
    useEffect(() => setValue(ai.localUrl), [ai.localUrl]);
    const apply = (localUrl: string) => {
        const url = localUrl.trim();
        if (url && url !== ai.localUrl) update({ localUrl: url });
    };

    return (
        <div className="grid gap-1.5">
            <div className="flex items-center justify-between text-xs">
                <span className="font-medium">Dirección del servidor</span>
                <span className="flex gap-1">
                    {LOCAL_SERVERS.map((server) => (
                        <Button key={server.url} variant="outline" size="xs" onClick={() => apply(server.url)}>
                            {server.label}
                        </Button>
                    ))}
                </span>
            </div>
            <InputGroup>
                <InputGroupAddon>
                    <Server className="size-3.5" />
                </InputGroupAddon>
                <InputGroupInput
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    onBlur={() => apply(value)}
                    onKeyDown={(e) => e.key === 'Enter' && apply(value)}
                    placeholder="http://localhost:11434/v1"
                    aria-label="Dirección del servidor"
                    spellCheck={false}
                />
            </InputGroup>
            <p className="text-[11px] text-muted-foreground">
                Ollama o LM Studio tienen que estar abiertos. Los modelos pequeños usan peor las herramientas del
                editor.
            </p>
        </div>
    );
}

type Connection =
    { state: 'idle' } | { state: 'busy' } | { state: 'ok'; ms: number } | { state: 'error'; message: string };

function ModelRow({ ai }: { ai: AiConfig }) {
    const update = useUserStore((s) => s.updateAiConfig);
    const ready = useKeysStore((s) => isReady(ai.provider, s));
    const model = chosenModel(ai);
    const { hint } = providerInfo(ai.provider);
    const [connection, setConnection] = useState<Connection>({ state: 'idle' });

    useEffect(() => setConnection({ state: 'idle' }), [ai.provider, ai.localUrl, model, ready]);

    const test = async () => {
        if (!model) return;
        setConnection({ state: 'busy' });
        try {
            setConnection({ state: 'ok', ms: await checkConnection(ai, model) });
        } catch (e) {
            setConnection({ state: 'error', message: errorMessage(e) });
        }
    };

    return (
        <div className="grid gap-1.5">
            <span className="text-xs font-medium">Modelo</span>
            <div className="flex gap-2">
                <ModelPicker
                    config={ai}
                    ready={ready}
                    value={model}
                    onChange={(id) => update({ models: { ...ai.models, [ai.provider]: id } })}
                    className="flex-1"
                />
                <Button
                    variant="outline"
                    size="sm"
                    disabled={!ready || !model || connection.state === 'busy'}
                    onClick={test}
                >
                    {connection.state === 'busy' && <Spinner />}
                    Probar conexión
                </Button>
            </div>
            {!ready && (
                <p className="text-[11px] text-muted-foreground">
                    {ai.provider === 'claudeCode'
                        ? 'Inicia la sesión de Claude Code para elegir el modelo.'
                        : 'Guarda la clave para elegir el modelo.'}
                </p>
            )}
            {ready && hint && <p className="text-[11px] text-pretty text-muted-foreground">{hint}</p>}
            {connection.state === 'ok' && (
                <p className="flex items-center gap-1.5 text-xs text-success">
                    <Check className="size-3.5" />
                    Conectado · respondió en {(connection.ms / 1000).toLocaleString('es', {
                        maximumFractionDigits: 1,
                    })}{' '}
                    s
                </p>
            )}
            {connection.state === 'error' && <p className="text-xs text-destructive">{connection.message}</p>}
        </div>
    );
}
