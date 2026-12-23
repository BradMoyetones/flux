import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronRight, CircleAlert, Copy, Maximize2, Pencil, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { api, type NodeRunData } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@flux/ui/popover';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { ScrollRow } from '@/components/scroll-row';
import { Tip } from '@/components/tip';
import { duration } from '@/shared/utils/time';
import { errorMessage } from '@/shared/utils/error-message';
import { asResponse, asText, bytes, fileNameOf, graphqlErrors, type Response } from '../../core/body';
import { completed, isCut } from '../../core/whole';
import { methodColor } from '../../plugins/http/method-color';
import { copyText, OutputView } from './output-view';
import { LINE_TAB, LINE_TABS } from './panel';
import { TabBadge } from './tab-badge';

type Pair = [name: string, value: string, note?: string];
type View = { id: string; label: string; count?: number } & (
    { text: string; lang: string; file?: string } | { pairs: Pair[] } | { hops: true }
);

const present = (value: unknown) => value !== null && value !== undefined;
const pairsOf = (value: unknown): Pair[] =>
    value && typeof value === 'object' ? Object.entries(value).map(([k, v]) => [k, String(v)]) : [];

function certificatePair({
    file,
    subject,
    expiresAt,
}: NonNullable<NonNullable<Response['request']>['certificate']>): Pair {
    const day = new Date(expiresAt);
    const text = day.toLocaleDateString('es', { day: '2-digit', month: '2-digit', year: 'numeric' });
    return ['Certificado', `${file} · ${subject} · ${day.getTime() < Date.now() ? 'caducó' : 'vence'} el ${text}`];
}

/** Una respuesta se ve como en las herramientas del navegador; cualquier otra salida, como JSON. */
function viewsOf(input: unknown, output: unknown, response: Response | null): View[] {
    const views: View[] = [];
    if (response) {
        const headers = pairsOf(response.headers);
        // Las ejecuciones guardadas por versiones anteriores no traen el sitio de cada cookie.
        const cookies = response.cookieList?.map((c): Pair => [c.name, c.value, c.domain]) ?? pairsOf(response.cookies);
        const hops = response.redirects?.length ?? 0;
        views.push({
            id: 'body',
            label: 'Respuesta',
            ...asText(response.body ?? '', response.headers['content-type'], response.url),
            ...(response.bodyEncoding === 'base64' && { file: fileNameOf(response) }),
        });
        views.push({ id: 'headers', label: 'Cabeceras', count: headers.length, pairs: headers });
        if (cookies.length) views.push({ id: 'cookies', label: 'Cookies', count: cookies.length, pairs: cookies });
        if (hops) views.push({ id: 'hops', label: 'Recorrido', count: hops, hops: true });
        if (response.request) {
            const { method, url, headers: sent, certificate } = response.request;
            views.push({
                id: 'sent',
                label: 'Lo enviado',
                pairs: [
                    ['Dirección', url],
                    ['Método', method],
                    ...(certificate ? [certificatePair(certificate)] : []),
                    ...pairsOf(sent),
                ],
            });
        }
    } else if (present(output)) {
        views.push({ id: 'output', label: 'Salida', ...asText(output) });
    }
    if (present(input)) views.push({ id: 'input', label: 'Entrada', ...asText(input) });
    return views;
}

/** Lo recortado, entero: se pide al ir a verlo. `gone`: ya no se conserva. */
function useWhole(data: Pick<Partial<NodeRunData>, 'input' | 'output'>, read: () => Promise<Whole>) {
    const { input, output } = data;
    const cut = useMemo(() => isCut(input) || isCut(output), [input, output]);
    const [found, setFound] = useState<{ of: unknown[]; whole: Whole }>();
    useEffect(() => {
        if (!cut) return;
        let current = true;
        read().then(
            (whole) => current && setFound({ of: [input, output], whole }),
            (error) => toast.error('No se pudo leer el resultado entero', { description: errorMessage(error) })
        );
        return () => {
            current = false;
        };
        // `read` cambia en cada dibujado; lo que pide solo cambia con los datos.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cut, input, output]);
    return useMemo(() => {
        // Lo de un resultado anterior no vale para este.
        const known = cut && found && found.of[0] === input && found.of[1] === output ? found.whole : undefined;
        const whole = completed({ input, output }, known ?? null);
        return { ...whole, gone: known !== undefined && (isCut(whole.input) || isCut(whole.output)) };
    }, [cut, found, input, output]);
}

type Whole = Awaited<ReturnType<typeof api.runs.whole>>;

/** Qué recibió y qué devolvió un nodo. Ocupa el alto de su padre; el texto tiene su propio scroll. */
export function NodeRunView({
    error,
    readWhole,
    status,
    onExpand,
    onExplain,
    fix,
    onSettings,
    ...data
}: Partial<NodeRunData> & {
    /** Lee entero lo que llega recortado. */
    readWhole: () => Promise<Whole>;
    /** Cómo acabó, para cuando no lo dice ya la propia respuesta. */
    status?: ReactNode;
    /** Si se da, un botón para verlo en grande. */
    onExpand?: () => void;
    /** Si se da, un botón para preguntar a la IA por el error. */
    onExplain?: () => void;
    /** Si el error es de un campo, cuál y cómo llegar a él: no hace falta la IA para eso. */
    fix?: { label: string; go: () => void };
    /** Lleva a los ajustes del nodo, donde se elige qué respuestas cuentan como un fallo. */
    onSettings?: () => void;
}) {
    const { input, output, gone } = useWhole(data, readWhole);
    const response = useMemo(() => asResponse(output), [output]);
    const refused = useMemo(() => (response ? graphqlErrors(response) : []), [response]);
    const views = useMemo(() => viewsOf(input, output, response), [input, output, response]);
    const [picked, setPicked] = useState<string>();
    const view = views.find((v) => v.id === picked) ?? views[0];

    if (!view && !error) return status;

    const expand = onExpand && (
        <Tip text="Ver en grande">
            <Button variant="ghost" size="icon-xs" aria-label="Ver en grande" onClick={onExpand}>
                <Maximize2 />
            </Button>
        </Tip>
    );

    return (
        <div className="flex h-full min-h-0 flex-col">
            {!(response && !error) && status}
            {error && (
                <div
                    role="alert"
                    // Respeta los saltos de línea: un error de un script trae las últimas líneas de su traza.
                    className="m-2 max-h-56 shrink-0 overflow-auto rounded-md bg-destructive/10 p-2 text-xs wrap-break-word whitespace-pre-wrap text-destructive"
                >
                    {error}
                    {onSettings && refused.length > 0 && response!.statusCode! < 400 && (
                        <p className="mt-1 text-muted-foreground">
                            El nodo falla porque la respuesta trae errores. Se cambia en{' '}
                            <button
                                type="button"
                                onClick={onSettings}
                                className="rounded-sm font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                            >
                                Ajustes
                            </button>
                            .
                        </p>
                    )}
                    {fix && (
                        <Button size="xs" variant="outline" className="mt-2 flex" onClick={fix.go}>
                            <Pencil />
                            Ir a «{fix.label}»
                        </Button>
                    )}
                    {!fix && onExplain && (
                        <Button size="xs" variant="outline" className="mt-2 flex" onClick={onExplain}>
                            <Sparkles />
                            Explicar el error
                        </Button>
                    )}
                </div>
            )}
            {response && (
                <Summary
                    response={response}
                    lang={views[0] && 'lang' in views[0] ? views[0].lang : ''}
                    errors={refused.length}
                />
            )}
            {/* Si el nodo falló, el error ya lo dice arriba. */}
            {!error && refused.length > 0 && (
                <div className="mx-2 mb-2 flex max-h-40 shrink-0 gap-2 overflow-auto rounded-md bg-destructive/10 p-2 text-xs text-destructive">
                    <CircleAlert className="mt-px size-3.5 shrink-0" />
                    <ul className="flex min-w-0 flex-col gap-1">
                        {refused.map(({ message, path, code }, i) => (
                            <li key={i} className="wrap-anywhere">
                                {message}
                                {(path || code) && (
                                    <span className="block font-mono opacity-80">
                                        {[path, code].filter(Boolean).join(' · ')}
                                    </span>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {gone && (
                <p className="shrink-0 px-3 py-2 text-xs text-muted-foreground">
                    Aquí solo queda el principio. Los resultados largos se conservan enteros en la última ejecución,
                    mientras Flux siga abierto.
                </p>
            )}
            {view && (
                <Tabs value={view.id} onValueChange={setPicked} className="min-h-0 flex-1 gap-0">
                    <div className="flex h-8 shrink-0 border-b">
                        <ScrollRow className="px-2">
                            <TabsList variant="line" className={LINE_TABS}>
                                {views.map((v) => (
                                    <TabsTrigger key={v.id} value={v.id} className={LINE_TAB}>
                                        {v.label}
                                        <TabBadge value={v.count} />
                                    </TabsTrigger>
                                ))}
                            </TabsList>
                        </ScrollRow>
                    </div>
                    {views.map((v) => (
                        <TabsContent key={v.id} value={v.id} className="min-h-0">
                            {'text' in v ? (
                                <OutputView
                                    text={v.text}
                                    lang={v.lang}
                                    name={v.label.toLowerCase()}
                                    file={v.file}
                                    page={v.id === 'body' && v.lang === 'HTML' ? { url: response?.url } : undefined}
                                    actions={expand}
                                />
                            ) : 'pairs' in v ? (
                                <Pairs pairs={v.pairs} actions={expand} />
                            ) : (
                                <Hops response={response!} />
                            )}
                        </TabsContent>
                    ))}
                </Tabs>
            )}
        </div>
    );
}

const FACT =
    'rounded-sm border-b border-dashed border-muted-foreground px-0.5 text-xs leading-4 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50';

function StatusBadge({ response }: { response: Response }) {
    const status = response.statusCode!;
    const tone =
        status < 300
            ? 'bg-success/15 text-success'
            : status < 400
              ? 'bg-muted text-muted-foreground'
              : 'bg-destructive/10 text-destructive';
    return (
        <span className={cn('rounded-md px-1.5 py-px font-semibold', tone)}>
            {status} {response.statusText}
        </span>
    );
}

/** Estado, tiempo, tamaño y versión. El tiempo y el tamaño se abren para ver de qué se componen. */
function Summary({ response, lang, errors }: { response: Response; lang: string; errors: number }) {
    const { statusCode, durationMs, sizeBytes, httpVersion, timings } = response;
    const size = sizeBytes ?? (typeof response.body === 'string' ? bytes(response.body) : undefined);
    const hops = response.redirects?.length ?? 0;
    const type = response.headers['content-type'];
    return (
        <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 tabular-nums">
            {statusCode !== undefined && <StatusBadge response={response} />}
            {errors > 0 && (
                <span className="rounded-md bg-destructive/10 px-1.5 py-px font-semibold text-destructive">
                    {errors === 1 ? '1 error' : `${errors} errores`}
                </span>
            )}
            {durationMs !== undefined &&
                (timings ? (
                    <Popover>
                        <PopoverTrigger className={FACT} title="Ver en qué se fue el tiempo">
                            {duration(durationMs)}
                        </PopoverTrigger>
                        <PopoverContent align="start" className="w-80">
                            <Timings timings={timings} total={durationMs} />
                        </PopoverContent>
                    </Popover>
                ) : (
                    <span className="text-xs text-muted-foreground">{duration(durationMs)}</span>
                ))}
            {size !== undefined && (
                <Popover>
                    <PopoverTrigger className={FACT} title="Ver el tamaño">
                        {typeof size === 'number' ? bytes(size) : size}
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-auto max-w-80">
                        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-xs select-text">
                            <dt className="text-muted-foreground">Cuerpo</dt>
                            <dd>{typeof size === 'number' ? bytes(size) : size}</dd>
                            <dt className="text-muted-foreground">Se lee como</dt>
                            <dd>{lang}</dd>
                            {type && (
                                <>
                                    <dt className="text-muted-foreground">Tipo</dt>
                                    <dd className="wrap-anywhere">{type}</dd>
                                </>
                            )}
                        </dl>
                    </PopoverContent>
                </Popover>
            )}
            {httpVersion && <span className="text-xs text-muted-foreground">{httpVersion}</span>}
            {hops > 0 && (
                <span className="text-xs text-muted-foreground">
                    · {hops === 1 ? '1 redirección' : `${hops} redirecciones`}
                </span>
            )}
        </div>
    );
}

function Timings({ timings, total }: { timings: NonNullable<Response['timings']>; total: number }) {
    const parts: [string, number][] = [
        ['Buscar el servidor (DNS)', timings.dnsMs],
        ['Conectar y cifrar', timings.connectMs],
        ['Esperar la respuesta', timings.waitMs],
        ['Descargar', timings.downloadMs],
    ];
    const sum = Math.max(
        total,
        parts.reduce((all, [, ms]) => all + ms, 0),
        1
    );
    let before = 0;
    return (
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1.5 text-xs tabular-nums">
            {parts.map(([label, ms]) => {
                const left = (before / sum) * 100;
                before += ms;
                return (
                    <div key={label} className="contents">
                        <span className="text-muted-foreground">{label}</span>
                        <span className="overflow-hidden rounded-[3px] bg-muted">
                            <span
                                className="block h-2 rounded-[3px] bg-primary"
                                style={{
                                    marginLeft: `min(${left}%, 98.5%)`,
                                    width: `${Math.max((ms / sum) * 100, 1.5)}%`,
                                }}
                            />
                        </span>
                        <span className="text-right">{ms} ms</span>
                    </div>
                );
            })}
        </div>
    );
}

/** Por dónde pasó la petición hasta la respuesta. */
function Hops({ response }: { response: Response }) {
    const { redirects = [], request } = response;
    const last = (response.durationMs ?? 0) - redirects.reduce((all, hop) => all + hop.durationMs, 0);
    return (
        <div className="flex h-full flex-col gap-3 overflow-auto p-3">
            {redirects.map((hop, i) => (
                <details key={i} open={i === 0} className="group/hop shrink-0 overflow-hidden rounded-lg border">
                    <summary className="flex cursor-default list-none items-center gap-2 px-2.5 py-1.5 outline-none hover:bg-muted/50 focus-visible:bg-muted [&::-webkit-details-marker]:hidden">
                        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/hop:rotate-90" />
                        <Hop status={<StatusBadge response={{ ...response, ...hop, statusText: '' }} />} {...hop} />
                    </summary>
                    <div className="border-t">
                        <Pairs pairs={pairsOf(hop.headers)} />
                    </div>
                </details>
            ))}
            <div className="flex shrink-0 items-center gap-2 rounded-lg border px-2.5 py-1.5">
                <Hop
                    status={<StatusBadge response={{ ...response, statusText: '' }} />}
                    method={request?.method ?? 'GET'}
                    url={response.url ?? ''}
                    durationMs={Math.max(last, 0)}
                />
            </div>
            <p className="text-xs leading-[17px] text-muted-foreground">
                El servidor respondió con otra dirección y Flux la siguió. Puedes cambiarlo en Ajustes › Redirecciones.
            </p>
        </div>
    );
}

function Hop({
    status,
    method,
    url,
    durationMs,
}: {
    status: ReactNode;
    method: string;
    url: string;
    durationMs: number;
}) {
    return (
        <>
            {status}
            <span className={cn('text-xs font-semibold', methodColor(method))}>{method}</span>
            <span className="min-w-0 flex-1 truncate text-xs" title={url}>
                {url}
            </span>
            <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{duration(durationMs)}</span>
        </>
    );
}

function Pairs({ pairs, actions }: { pairs: Pair[]; actions?: ReactNode }) {
    return (
        <div className="group/pairs relative h-full min-h-0">
            <dl className="grid h-full grid-cols-[minmax(7rem,max-content)_minmax(0,1fr)] content-start gap-x-4 gap-y-0.5 overflow-auto px-3 py-2.5 font-mono text-xs leading-relaxed select-text">
                {pairs.map(([name, value, note], i) => (
                    <div key={i} className="contents">
                        <dt className="text-muted-foreground">{name}</dt>
                        <dd className="wrap-anywhere">
                            {value}
                            {note && <span className="text-muted-foreground"> · {note}</span>}
                        </dd>
                    </div>
                ))}
            </dl>
            {pairs.length > 0 && (
                <div className="absolute top-1.5 right-2 flex rounded-md bg-background opacity-0 transition-opacity group-hover/pairs:opacity-100 focus-within:opacity-100">
                    <Tip text="Copiar">
                        <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label="Copiar"
                            onClick={() => copyText(pairs.map(([name, value]) => `${name}: ${value}`).join('\n'))}
                        >
                            <Copy />
                        </Button>
                    </Tip>
                    {actions}
                </div>
            )}
        </div>
    );
}
