import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { getVersion } from '@tauri-apps/api/app';
import { ArrowRight, Check, ChevronDown, ChevronRight, Copy, Download, Lock, Maximize2, Pin } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { api, type KeyValueRow, type NodeField } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Checkbox } from '@flux/ui/checkbox';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@flux/ui/dropdown-menu';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { Switch } from '@flux/ui/switch';
import { errorMessage } from '@/shared/utils/error-message';
import { asResponse } from '../../core/body';
import { followOperation, operationsOf } from '../../core/graphql';
import { joinUrl, splitUrl } from '../../core/request-url';
import { isUsed } from '../../core/rows';
import { ImportDialog } from '../../ui/components/import-dialog';
import { Code, RowsTable, TableBar, TableRow, TableText } from '../../ui/components/key-value-table';
import { TabBadge } from '../../ui/components/tab-badge';
import { ConfigTabs } from '../config-tabs';
import { ExpressionInput } from '../expression/expression-field';
import { FieldRow } from '../config-form';
import type { NodeFormProps } from '../node-forms';
import { activeFields, defaultConfig, fieldValue } from '../specs';
import { automaticHeaders, READS, sendsBody, type AutomaticHeader } from './automatic-headers';
import { methodColor } from './method-color';

type Config = Record<string, unknown>;

/** El nodo HTTP: la dirección arriba y, debajo, una pestaña por cada parte de la petición. */
export function RequestForm({
    spec,
    config,
    settings,
    output,
    problems,
    tab,
    onTab,
    onChange,
    onExpand,
}: NodeFormProps) {
    const full: Config = { ...defaultConfig(spec), ...config };
    const patch = (change: Config) => onChange({ ...config, ...change });
    const replace = (imported: Config) => onChange({ ...defaultConfig(spec), ...imported });
    const encode = full.encodeParams !== false;
    // Un cURL importado los trae en la dirección: se ven en la tabla sin moverlos hasta que se editan.
    const inUrl = splitUrl(String(full.url), [], encode);
    const params = [...inUrl.queryParams, ...(full.queryParams as KeyValueRow[])];
    const agent = useAgent();
    const automatic = automaticHeaders(full, agent);
    const form = useRef<HTMLDivElement>(null);
    const goToCertificate = () => {
        onTab('Ajustes');
        requestAnimationFrame(() =>
            form.current?.querySelector('[data-section="Certificado de cliente"]')?.scrollIntoView({ block: 'start' })
        );
    };
    const [certificate, ...certificateDetails] = activeFields(spec.fields, config)
        .filter((field) => field.key.startsWith('certificate'))
        .map((field, i) => (
            <FieldRow
                key={`${field.key}:${field.label}`}
                field={field}
                value={fieldValue(spec.fields, field.key, config)}
                config={full}
                problem={problems?.[field.key]}
                layout={i ? 'stacked' : 'inline'}
                onReset={!i && full.certificate !== 'none' ? () => patch(NO_CERTIFICATE) : undefined}
                resetLabel="Quitar"
                onChange={patch}
            />
        ));

    const importText = async (text: string) => {
        try {
            replace(await api.nodes.import(spec.type, text));
            toast.success('Petición importada');
        } catch (e) {
            toast.error(errorMessage(e));
        }
    };
    const copyText = () =>
        api.nodes
            .export(spec.type, config)
            .then((text) => navigator.clipboard.writeText(text))
            .then(
                () =>
                    toast.success(
                        full.authType === 'oauth2'
                            ? `cURL copiado, sin el token de «${full.oauthAccess}»`
                            : 'cURL copiado, con las {{ }} sin resolver'
                    ),
                (e) => toast.error('No se pudo copiar', { description: errorMessage(e) })
            );

    return (
        <div ref={form} className="@container/form flex h-full min-h-0 flex-col">
            <div className="flex shrink-0 flex-col gap-2 px-3 pt-3 pb-2 @min-[560px]/form:px-4">
                <AddressBar
                    methods={spec.fields.find((f) => f.key === 'method')}
                    placeholder={spec.fields.find((f) => f.key === 'url')?.placeholder ?? undefined}
                    config={full}
                    encode={encode}
                    problem={problems?.url}
                    onChange={patch}
                    onPasteCommand={importText}
                />
                <div className="flex items-center gap-1.5">
                    <ImportDialog spec={spec} onImport={replace}>
                        <Button variant="ghost" size="xs" className="-ml-2">
                            <Download />
                            {spec.import?.label}
                        </Button>
                    </ImportDialog>
                    <Button variant="ghost" size="xs" onClick={copyText}>
                        <Copy />
                        {spec.import?.export}
                    </Button>
                    {onExpand && (
                        <Button variant="ghost" size="xs" className="-mr-2 ml-auto" onClick={onExpand}>
                            <Maximize2 />
                            Ampliar
                        </Button>
                    )}
                </div>
            </div>
            <ConfigTabs
                fields={spec.fields}
                config={{ ...config, queryParams: params }}
                settings={settings}
                problems={problems}
                // El cuerpo se puede escribir aunque ese método no lo envíe.
                shown={{ ...config, sendBody: true }}
                controls={{
                    sendBody: null,
                    sendUserAgent: null,
                    sendAcceptEncoding: null,
                    bodyType: (
                        <BodyType
                            field={spec.fields.find((f) => f.key === 'bodyType')}
                            config={full}
                            onChange={patch}
                        />
                    ),
                    graphqlOperation: <OperationField config={full} onChange={patch} />,
                    certificate,
                    certificateFile: certificateDetails,
                    certificateKey: null,
                    certificatePassword: null,
                }}
                extras={{
                    Parámetros: {
                        after: (
                            <Note>
                                Lo que escribas tras <Code>?</Code> en la dirección aparece aquí, y al revés.
                            </Note>
                        ),
                    },
                    Autenticación: {
                        after:
                            full.authType === 'none' ? (
                                <Note>
                                    La petición sale sin identificarse. Si antes hay un nodo que inicia sesión, sus
                                    cookies bastan. Si te dieron un certificado, va en{' '}
                                    <button type="button" className={LINK} onClick={goToCertificate}>
                                        Ajustes
                                    </button>
                                    .
                                </Note>
                            ) : (
                                AUTH_NOTES[String(full.authType)]
                            ),
                    },
                    Cabeceras: {
                        badge:
                            (full.headers as KeyValueRow[]).filter(isUsed).length +
                            automatic.filter((h) => h.state === 'sent').length,
                        after: <Automatic headers={automatic} onToggle={patch} onGo={onTab} />,
                    },
                    Cuerpo: {
                        badge: sendsBody(full) || full.bodyType === 'graphql',
                        after: full.bodyType === 'none' && <Note>Esta petición no lleva cuerpo.</Note>,
                    },
                    Cookies: {
                        after: (
                            <ReceivedCookies
                                output={output}
                                onPin={(name, value) => {
                                    const rows = full.cookies as KeyValueRow[];
                                    const kept = rows.filter((row) => row.key !== name);
                                    patch({ cookies: [...kept, { key: name, value, enabled: true }] });
                                }}
                            />
                        ),
                    },
                }}
                tab={tab}
                onTab={onTab}
                onChange={(change) => {
                    // Al editar la tabla, los de la dirección pasan a ella.
                    if ('queryParams' in change) return patch({ ...change, url: inUrl.url });
                    if ('graphqlQuery' in change) {
                        const [before, after] = [String(full.graphqlQuery), String(change.graphqlQuery)];
                        const graphqlOperation = followOperation(before, after, String(full.graphqlOperation));
                        return patch({ ...change, graphqlOperation });
                    }
                    patch(change);
                }}
            />
        </div>
    );
}

function useAgent() {
    const [version, setVersion] = useState('');
    useEffect(() => {
        getVersion().then(setVersion, console.error);
    }, []);
    return `Flux/${version}`;
}

const Note = ({ children }: { children: ReactNode }) => (
    <p className="text-xs leading-[17px] text-muted-foreground">{children}</p>
);

const LINK = 'rounded-sm text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50';

/** Sin rastro del que hubiera, tampoco de su contraseña. */
const NO_CERTIFICATE = { certificate: 'none', certificateFile: '', certificateKey: '', certificatePassword: '' };

const AUTH_NOTES: Record<string, ReactNode> = {
    oauth2: (
        <Note>
            Se envía como <Code>Authorization: Bearer …</Code>. El token está en el llavero, no en el flujo, y Flux pide
            otro cuando caduca.
        </Note>
    ),
    digest: <Note>Flux espera la pregunta del servidor (401) y responde sin enviar la contraseña.</Note>,
};

function AddressBar({
    methods,
    placeholder,
    config,
    encode,
    problem,
    onChange,
    onPasteCommand,
}: {
    methods: NodeField | undefined;
    placeholder?: string;
    config: Config;
    encode: boolean;
    problem?: string;
    onChange: (patch: Config) => void;
    onPasteCommand: (text: string) => void;
}) {
    const url = String(config.url);
    const rows = config.queryParams as KeyValueRow[];
    // Lo escrito se enseña tal cual mientras siga siendo lo que hay guardado: volver a generarlo movería el cursor.
    const typed = useRef<{ text: string; url: string; rows: string }>(null);
    const same = typed.current?.url === url && typed.current.rows === JSON.stringify(rows);
    const shown = same ? typed.current!.text : joinUrl(url, rows, encode);

    return (
        <div>
            <div
                aria-invalid={problem !== undefined || undefined}
                className={cn(
                    'flex h-8 rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30',
                    problem !== undefined && 'border-destructive ring-3 ring-destructive/20'
                )}
                onPasteCapture={(event) => {
                    const text = event.clipboardData.getData('text');
                    if (!/^\s*curl\s/.test(text)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    onPasteCommand(text);
                }}
            >
                <MethodMenu field={methods} value={String(config.method)} onChange={(method) => onChange({ method })} />
                <ExpressionInput
                    value={shown}
                    onChange={(text) => {
                        const next = splitUrl(text, rows, encode);
                        typed.current = { text, url: next.url, rows: JSON.stringify(next.queryParams) };
                        onChange(next);
                    }}
                    placeholder={placeholder}
                    label="Dirección"
                    className="flex items-center border-0 bg-transparent font-sans text-sm focus-within:ring-0 dark:bg-transparent [&>.cm-editor]:min-w-0 [&>.cm-editor]:flex-1"
                />
            </div>
            {problem && <p className="mt-1 text-[11px] leading-snug text-destructive">{problem}</p>}
        </div>
    );
}

function MethodMenu({
    field,
    value,
    onChange,
}: {
    field: NodeField | undefined;
    value: string;
    onChange: (method: string) => void;
}) {
    const [open, setOpen] = useState(false);
    const options = field?.kind === 'select' ? field.options : [];
    const pick = (method: string) => {
        onChange(method);
        setOpen(false);
    };
    return (
        <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger
                aria-label={`Método: ${value}`}
                className={cn(
                    'flex shrink-0 items-center gap-0.5 rounded-l-lg border-r border-input pr-1.5 pl-2.5 text-xs font-semibold outline-none hover:bg-muted focus-visible:bg-muted',
                    methodColor(value)
                )}
            >
                <span className="max-w-24 truncate">{value}</span>
                <ChevronDown className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-40">
                {options.map((option) => (
                    <DropdownMenuItem key={option.value} onSelect={() => pick(option.value)}>
                        <span className={cn('flex-1 text-xs font-semibold', methodColor(option.value))}>
                            {option.label}
                        </span>
                        {option.value === value && <Check />}
                    </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <Input
                    aria-label="Otro método"
                    placeholder="Otro…"
                    defaultValue={options.some((o) => o.value === value) ? '' : value}
                    className="uppercase placeholder:normal-case"
                    onKeyDown={(event) => {
                        // El menú usa las letras para saltar entre sus opciones.
                        if (event.key !== 'Escape' && event.key !== 'Tab') event.stopPropagation();
                        const method = event.currentTarget.value.trim();
                        if (event.key === 'Enter' && method)
                            pick(method.includes('{{') ? method : method.toUpperCase());
                    }}
                />
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

const WARNING = 'flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-xs';

/** La que se ejecuta: la elegida o, sin elegir, la primera. Igual que `parts` en `plugins/http/graphql.rs`. */
function chosenOperation(config: Config) {
    const all = operationsOf(String(config.graphqlQuery));
    const wanted = String(config.graphqlOperation).trim();
    return all.length > 1 && wanted ? all.find((o) => o.name === wanted) : all[0];
}

const KINDS = { query: 'consulta', mutation: 'mutación', subscription: 'suscripción' };

/** Cuál de las operaciones de la consulta se ejecuta. Con una sola no hay nada que elegir. */
function OperationField({ config, onChange }: { config: Config; onChange: (patch: Config) => void }) {
    const id = useId();
    const all = operationsOf(String(config.graphqlQuery)).filter((o) => o.name);
    if (all.length < 2) return null;
    const wanted = String(config.graphqlOperation).trim();
    const chosen = chosenOperation(config);
    return (
        <div className="space-y-1" aria-invalid={!chosen || undefined}>
            <Label htmlFor={id} className="text-[13px] font-normal text-muted-foreground">
                Operación
            </Label>
            <Select value={chosen?.name ?? ''} onValueChange={(graphqlOperation) => onChange({ graphqlOperation })}>
                <SelectTrigger id={id} className="w-full" aria-invalid={!chosen || undefined}>
                    <SelectValue placeholder={`«${wanted}» no está en la consulta`} />
                </SelectTrigger>
                <SelectContent>
                    {all.map(({ kind, name }) => (
                        <SelectItem key={name} value={name}>
                            {name} · {KINDS[kind]}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            <Note>La consulta trae varias: elige cuál se ejecuta.</Note>
        </div>
    );
}

function BodyType({
    field,
    config,
    onChange,
}: {
    field: NodeField | undefined;
    config: Config;
    onChange: (patch: Config) => void;
}) {
    if (field?.kind !== 'select') return null;
    const method = String(config.method);
    const asked = config.sendBody === true;
    const graphql = config.bodyType === 'graphql';
    return (
        <>
            <div role="radiogroup" aria-label={field.label} className="flex flex-wrap gap-1">
                {field.options.map((option) => {
                    const on = option.value === config.bodyType;
                    return (
                        <button
                            key={option.value}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            onClick={() =>
                                onChange({
                                    bodyType: option.value,
                                    // Lo normal en GraphQL, también para leer.
                                    ...(option.value === 'graphql' && method === 'GET' && { method: 'POST' }),
                                })
                            }
                            className={cn(
                                'h-[26px] rounded-md px-2 text-xs font-medium text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50',
                                on && 'bg-accent text-primary hover:bg-accent hover:text-primary'
                            )}
                        >
                            {option.label}
                        </button>
                    );
                })}
            </div>
            {graphql && READS.includes(method) && (
                <div className={WARNING}>
                    <span className="flex-1">
                        {chosenOperation(config)?.kind === 'mutation'
                            ? `Una mutación no se puede enviar con ${method}.`
                            : `Con ${method} la consulta va en la dirección. No todos los servidores la aceptan.`}
                    </span>
                    <Button variant="outline" size="xs" onClick={() => onChange({ method: 'POST' })}>
                        Usar POST
                    </Button>
                </div>
            )}
            {!graphql && config.bodyType !== 'none' && READS.includes(method) && (
                <label className={WARNING}>
                    <span className="flex-1">
                        {asked ? `Se enviará también con ${method}.` : `Con ${method} no se envía cuerpo.`} Algunas API
                        lo piden.
                    </span>
                    <span>Enviarlo</span>
                    <Switch size="sm" checked={asked} onCheckedChange={(sendBody) => onChange({ sendBody })} />
                </label>
            )}
        </>
    );
}

/** Las cabeceras que se envían sin escribirlas, y de dónde sale cada una. */
function Automatic({
    headers,
    onToggle,
    onGo,
}: {
    headers: AutomaticHeader[];
    onToggle: (patch: Config) => void;
    onGo: (tab: string) => void;
}) {
    const [open, setOpen] = useState(true);
    return (
        <div>
            <button
                type="button"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
                className="flex min-h-6 w-full items-center gap-1.5 rounded-md font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
                <ChevronRight className={cn('size-3.5 transition-transform', open && 'rotate-90')} />
                Automáticas
                <TabBadge value={headers.filter((h) => h.state === 'sent').length} />
            </button>
            {open && (
                <div className="mt-1.5">
                    <RowsTable label="Cabeceras automáticas">
                        {headers.map((header) => (
                            <TableRow
                                key={header.name}
                                off={header.state !== 'sent'}
                                start={
                                    header.toggle ? (
                                        <Checkbox
                                            aria-label={`Enviar ${header.name}`}
                                            checked={header.state === 'sent'}
                                            disabled={header.state === 'own'}
                                            onCheckedChange={(on) => onToggle({ [header.toggle!]: on === true })}
                                        />
                                    ) : (
                                        <Lock
                                            className="size-3.5 text-muted-foreground"
                                            aria-label={header.from ? `Viene de ${header.from}` : 'Va siempre'}
                                        />
                                    )
                                }
                                name={<TableText title={header.name}>{header.name}</TableText>}
                                value={
                                    <TableText title={header.value}>
                                        {header.state === 'own' ? 'Se usa la tuya' : header.value}
                                    </TableText>
                                }
                                note={<TableText>{header.from && `De ${header.from}`}</TableText>}
                                end={
                                    header.from && (
                                        <Button
                                            variant="ghost"
                                            size="icon-xs"
                                            className="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                                            aria-label={`Ir a ${header.from}`}
                                            title={`Ir a ${header.from}`}
                                            onClick={() => onGo(header.from!)}
                                        >
                                            <ArrowRight />
                                        </Button>
                                    )
                                }
                            />
                        ))}
                    </RowsTable>
                </div>
            )}
        </div>
    );
}

function ReceivedCookies({ output, onPin }: { output: unknown; onPin: (name: string, value: string) => void }) {
    const cookies = asResponse(output)?.cookieList ?? [];
    if (!cookies.length) return <Note>Al probar el nodo, aquí verás las cookies que envía cada sitio.</Note>;
    return (
        <div>
            <TableBar label="Recibidas en la última respuesta" />
            <div className="overflow-hidden rounded-lg border">
                {cookies.map((cookie) => (
                    <div
                        key={`${cookie.domain} ${cookie.name}`}
                        className="grid grid-cols-[minmax(80px,2fr)_minmax(0,3fr)_30px] items-center border-t text-xs first:border-t-0"
                    >
                        <span className="min-w-0 px-2 py-1 wrap-anywhere">
                            {cookie.name}
                            <span className="block text-muted-foreground">{cookie.domain}</span>
                        </span>
                        <TableText title={cookie.value}>{cookie.value}</TableText>
                        <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Enviar siempre ${cookie.name}`}
                            title="Enviarla siempre"
                            onClick={() => onPin(cookie.name, cookie.value)}
                        >
                            <Pin />
                        </Button>
                    </div>
                ))}
            </div>
        </div>
    );
}
