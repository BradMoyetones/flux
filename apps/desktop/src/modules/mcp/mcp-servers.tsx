import { useEffect, useState, type ClipboardEvent, type FormEvent } from 'react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { ChevronDown, Plus, RotateCcw, Trash2, Wrench, X } from 'lucide-react';
import { api, type McpPermission, type McpServer, type McpTool, type NewMcpServer } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { Spinner } from '@flux/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { confirmAction } from '@/components/confirm-dialog';
import { TONE_DOT, whoUses } from '@/modules/connections/connector';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { readServerJson } from './claude-config';

const EMPTY: NewMcpServer = { name: '', url: '', header: '', key: '', command: '', env: [] };

const ACCESS = { open: 'Sin clave', key: 'Con clave', login: 'Con tu cuenta', command: 'En este equipo' } as const;

/** Dónde está el servidor: en una dirección, o es un programa que Flux lanza aquí. */
type Where = 'url' | 'command';

/** Conectar, revisar y quitar servidores MCP, y decidir qué puede usar un agente sin preguntar. */
export function McpServers() {
    const servers = useUserStore((s) => s.mcp);
    const [form, setForm] = useState(EMPTY);
    const [where, setWhere] = useState<Where>('url');
    /** Se está conectando: si pide una cuenta, espera a que la persona acepte en el navegador. */
    const [waiting, setWaiting] = useState<Where | null>(null);
    const [open, setOpen] = useState<string | null>(null);

    const connect = async (server: NewMcpServer) => {
        if (server.command) {
            const ok = await confirmAction({
                title: `Ejecutar «${server.name.trim()}» en este equipo`,
                message:
                    `Flux ejecutará «${server.command.trim()}» con los permisos de tu usuario cada vez que use el servidor: ` +
                    'puede leer y cambiar tus archivos y conectarse a internet. Conéctalo solo si confías en quien lo hizo. ' +
                    'Si la orden cambia, tendrás que permitirla de nuevo.',
                action: 'Ejecutar y conectar',
            });
            if (!ok) return;
        }
        setWaiting(server.command ? 'command' : 'url');
        try {
            await api.mcp.connect(server);
            toast.success(`«${server.name.trim()}» está conectado`);
            setForm(EMPTY);
        } catch (e) {
            toast.error(errorMessage(e));
        } finally {
            setWaiting(null);
        }
    };

    const submit = (e: FormEvent) => {
        e.preventDefault();
        void connect(
            where === 'command'
                ? { ...EMPTY, name: form.name, command: form.command, env: form.env }
                : { ...form, command: '', env: [] }
        );
    };

    // Casi todos los servidores dan su configuración en JSON: pegada, se reparte en los campos.
    const paste = (e: ClipboardEvent<HTMLInputElement>) => {
        const pasted = readServerJson(e.clipboardData.getData('text'));
        if (!pasted) return;
        e.preventDefault();
        setForm((f) => ({
            ...f,
            name: f.name || pasted.name,
            command: pasted.command,
            url: pasted.url,
            env: pasted.env,
        }));
        setWhere(pasted.command ? 'command' : 'url');
        toast.success('Configuración leída: revisa los campos y conecta');
    };

    const setEnv = (i: number, patch: Partial<NewMcpServer['env'][number]>) =>
        setForm((f) => ({ ...f, env: f.env.map((v, j) => (j === i ? { ...v, ...patch } : v)) }));

    // Con clave hay que escribirla otra vez; con cuenta basta volver a pasar por el navegador.
    const reconnect = ({ name, url, header, access }: McpServer) =>
        access === 'key' ? setForm({ ...EMPTY, name, url, header }) : connect({ ...EMPTY, name, url, header });

    const remove = async ({ name }: McpServer) => {
        const users = await api.nodes.connectorUsers('mcp').catch(() => []);
        const ok = await confirmAction({
            title: `Quitar «${name}»`,
            message: `Flux borra su clave o su permiso de este equipo. ${whoUses(users, name, true)}`.trim(),
            action: 'Quitar',
        });
        if (ok) await api.mcp.remove(name).catch((e) => toast.error(errorMessage(e)));
    };

    return (
        <div className="flex flex-col gap-3">
            {servers.map((server) => (
                <article key={server.name} className="rounded-lg border bg-card">
                    <div className="flex items-center gap-3 p-3">
                        <span
                            className={cn(
                                'size-2 shrink-0 rounded-full',
                                TONE_DOT[server.expired ? 'danger' : 'success']
                            )}
                            aria-hidden
                        />
                        <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">{server.name}</p>
                            <p className="truncate text-xs text-muted-foreground" title={server.url || server.command}>
                                {server.expired ? 'Ya no acepta la clave o el permiso' : ACCESS[server.access]} ·{' '}
                                {server.access === 'command' ? (
                                    <span className="font-mono">{server.command}</span>
                                ) : (
                                    server.url
                                )}
                            </p>
                        </div>
                        {server.expired ? (
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={waiting !== null}
                                onClick={() => reconnect(server)}
                            >
                                <RotateCcw />
                                Conectar de nuevo
                            </Button>
                        ) : (
                            <Button
                                variant="ghost"
                                size="sm"
                                aria-expanded={open === server.name}
                                onClick={() => setOpen(open === server.name ? null : server.name)}
                            >
                                <Wrench />
                                Herramientas
                                <ChevronDown
                                    className={cn('transition-transform', open === server.name && 'rotate-180')}
                                />
                            </Button>
                        )}
                        <Button
                            variant="destructive"
                            size="icon-sm"
                            aria-label={`Quitar ${server.name}`}
                            title="Quitar"
                            disabled={waiting !== null}
                            onClick={() => remove(server)}
                        >
                            <Trash2 />
                        </Button>
                    </div>
                    {open === server.name && !server.expired && <Tools server={server.name} />}
                </article>
            ))}

            {waiting ? (
                <div className="flex items-center gap-3 rounded-lg border border-dashed p-3" role="status">
                    <Spinner />
                    <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                        {waiting === 'command'
                            ? 'Arrancando el servidor. La primera vez puede tardar mientras descarga lo que necesita.'
                            : 'Conectando. Si el servidor pide una cuenta, entra y acepta en el navegador.'}
                    </p>
                    <Button variant="outline" size="sm" onClick={() => api.mcp.cancel()}>
                        Cancelar
                    </Button>
                </div>
            ) : (
                <form onSubmit={submit} className="flex flex-col gap-3 rounded-lg border border-dashed p-3">
                    <Tabs value={where} onValueChange={(value) => setWhere(value as Where)}>
                        <TabsList className="w-full">
                            <TabsTrigger value="url">Por dirección</TabsTrigger>
                            <TabsTrigger value="command">En este equipo</TabsTrigger>
                        </TabsList>
                    </Tabs>
                    <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                        <Field id="mcp-name" label="Nombre">
                            <Input
                                id="mcp-name"
                                required
                                maxLength={60}
                                placeholder="Mi servidor"
                                value={form.name}
                                onChange={(e) => setForm({ ...form, name: e.target.value })}
                            />
                        </Field>
                        {where === 'url' ? (
                            <Field id="mcp-url" label="Dirección">
                                <Input
                                    id="mcp-url"
                                    required
                                    type="url"
                                    placeholder="https://mcp.ejemplo.com/mcp"
                                    value={form.url}
                                    onPaste={paste}
                                    onChange={(e) => setForm({ ...form, url: e.target.value })}
                                />
                            </Field>
                        ) : (
                            <Field id="mcp-command" label="Orden">
                                <Input
                                    id="mcp-command"
                                    required
                                    spellCheck={false}
                                    autoComplete="off"
                                    className="font-mono md:text-xs"
                                    placeholder="npx -y @modelcontextprotocol/server-filesystem C:\Users\tú\Documentos"
                                    value={form.command}
                                    onPaste={paste}
                                    onChange={(e) => setForm({ ...form, command: e.target.value })}
                                />
                            </Field>
                        )}
                    </div>
                    {where === 'url' ? (
                        <>
                            <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                                <Field id="mcp-key" label="Clave (opcional)">
                                    <Input
                                        id="mcp-key"
                                        type="password"
                                        autoComplete="off"
                                        placeholder="Si el servidor te dio una"
                                        value={form.key}
                                        onChange={(e) => setForm({ ...form, key: e.target.value })}
                                    />
                                </Field>
                                <Field id="mcp-header" label="Va en la cabecera">
                                    <Input
                                        id="mcp-header"
                                        placeholder="Authorization"
                                        disabled={!form.key}
                                        value={form.header}
                                        onChange={(e) => setForm({ ...form, header: e.target.value })}
                                    />
                                </Field>
                            </div>
                            <p className="text-xs text-muted-foreground">
                                Sin clave, Flux entra directamente o, si el servidor pide una cuenta, abre el navegador
                                para que aceptes. La clave y el permiso se guardan en el llavero del sistema.
                            </p>
                        </>
                    ) : (
                        <>
                            <div role="group" aria-labelledby="mcp-env" className="flex flex-col gap-1.5">
                                <div className="flex items-center justify-between gap-3">
                                    <span id="mcp-env" className="text-xs font-medium">
                                        Variables de entorno (opcional)
                                    </span>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className="h-6 px-1.5 text-xs"
                                        onClick={() => setForm({ ...form, env: [...form.env, { key: '', value: '' }] })}
                                    >
                                        <Plus />
                                        Añadir
                                    </Button>
                                </div>
                                {form.env.map((v, i) => (
                                    <div key={i} className="flex gap-1">
                                        <Input
                                            aria-label="Nombre de la variable"
                                            placeholder="API_KEY"
                                            spellCheck={false}
                                            className="min-w-0 flex-1 font-mono md:text-xs"
                                            value={v.key}
                                            onChange={(e) => setEnv(i, { key: e.target.value })}
                                        />
                                        <Input
                                            aria-label={`Valor de ${v.key || 'la variable'}`}
                                            type="password"
                                            autoComplete="off"
                                            placeholder="Valor"
                                            className="min-w-0 flex-[2]"
                                            value={v.value}
                                            onChange={(e) => setEnv(i, { value: e.target.value })}
                                        />
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            aria-label={`Quitar ${v.key || 'la variable'}`}
                                            onClick={() =>
                                                setForm({ ...form, env: form.env.filter((_, j) => j !== i) })
                                            }
                                        >
                                            <X />
                                        </Button>
                                    </div>
                                ))}
                            </div>
                            <p className="text-xs text-muted-foreground">
                                Flux lanza esta orden en tu equipo cada vez que usa el servidor y habla con él por su
                                entrada y su salida. Es la que dan sus instrucciones como «command» y «args»; también
                                puedes pegar aquí el JSON de su configuración. Las variables se guardan en el llavero
                                del sistema.
                            </p>
                        </>
                    )}
                    <Button type="submit" className="self-start">
                        <Plus />
                        Conectar
                    </Button>
                </form>
            )}
        </div>
    );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={id} className="text-xs">
                {label}
            </Label>
            {children}
        </div>
    );
}

const DEFAULT = 'default';

/** Las herramientas de un servidor, con lo que puede hacer un agente con cada una. */
function Tools({ server }: { server: string }) {
    const [tools, setTools] = useState<McpTool[] | null>(null);
    const [problem, setProblem] = useState('');

    useEffect(() => {
        api.mcp
            .tools(server)
            .then(setTools)
            .catch((e) => setProblem(errorMessage(e)));
    }, [server]);

    const choose = async (tool: McpTool, value: string) => {
        const permission = value === DEFAULT ? null : (value as McpPermission);
        try {
            await api.mcp.allow(server, tool.name, permission);
            setTools((all) => all?.map((t) => (t.name === tool.name ? { ...t, permission } : t)) ?? null);
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };

    if (problem) return <p className="border-t p-3 text-xs text-destructive">{problem}</p>;
    if (!tools)
        return (
            <div className="flex items-center gap-2 border-t p-3 text-xs text-muted-foreground" role="status">
                <Spinner /> Preguntando al servidor…
            </div>
        );
    if (!tools.length) return <p className="border-t p-3 text-xs text-muted-foreground">No ofrece herramientas.</p>;

    return (
        <ul className="flex flex-col divide-y border-t">
            {tools.map((tool) => (
                <li key={tool.name} className="flex items-center gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                        <p className="truncate font-mono text-xs">{tool.name}</p>
                        {tool.description && (
                            <p className="line-clamp-2 text-xs text-muted-foreground" title={tool.description}>
                                {tool.description}
                            </p>
                        )}
                    </div>
                    <Select value={tool.permission ?? DEFAULT} onValueChange={(value) => choose(tool, value)}>
                        <SelectTrigger
                            size="sm"
                            className="w-44 shrink-0 text-xs"
                            aria-label={`Qué puede hacer un agente con ${tool.name}`}
                        >
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value={DEFAULT} className="text-xs">
                                {tool.acts ? 'Preguntar (cambia algo)' : 'Usar (solo consulta)'}
                            </SelectItem>
                            <SelectItem value="allow" className="text-xs">
                                Usar sin preguntar
                            </SelectItem>
                            <SelectItem value="ask" className="text-xs">
                                Preguntar siempre
                            </SelectItem>
                            <SelectItem value="block" className="text-xs">
                                Bloquear
                            </SelectItem>
                        </SelectContent>
                    </Select>
                </li>
            ))}
        </ul>
    );
}
