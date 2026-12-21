import { useEffect, useMemo, useState } from 'react';
import { Braces, Copy, Maximize2, Pencil, Sparkles, WrapText } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { api, type NodeRunData } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { Toggle } from '@flux/ui/toggle';
import { CodeView } from '@/components/code-view';
import { ScrollRow } from '@/components/scroll-row';
import { Tip } from '@/components/tip';
import { errorMessage } from '@/shared/utils/error-message';
import { duration } from '@/shared/utils/time';
import { asResponse, asText, bytes, canFormat, pretty, withBase, type Response } from '../../core/body';
import { LINE_TAB, LINE_TABS } from './panel';

type View = { id: string; label: string } & ({ text: string; lang: string } | { pairs: [string, string][] });

const present = (value: unknown) => value !== null && value !== undefined;
const pairs = (value: unknown): [string, string][] =>
    value && typeof value === 'object' ? Object.entries(value).map(([k, v]) => [k, String(v)]) : [];

/** Una respuesta se ve como en las herramientas del navegador; cualquier otra salida, como JSON. */
function viewsOf(input: unknown, output: unknown, response: Response | null): View[] {
    const views: View[] = [];
    if (response) {
        views.push({
            id: 'body',
            label: 'Respuesta',
            ...asText(response.body ?? '', response.headers['content-type'], response.url),
        });
        views.push({ id: 'headers', label: 'Cabeceras', pairs: pairs(response.headers) });
        const cookies = pairs(response.cookies);
        if (cookies.length) views.push({ id: 'cookies', label: 'Cookies', pairs: cookies });
    } else if (present(output)) {
        views.push({ id: 'output', label: 'Salida', ...asText(output) });
    }
    if (present(input)) views.push({ id: 'input', label: 'Entrada', ...asText(input) });
    return views;
}

/** Qué recibió y qué devolvió un nodo. Ocupa el alto de su padre; el texto tiene su propio scroll. */
export function NodeRunView({
    input,
    output,
    error,
    onExpand,
    onExplain,
    fix,
}: Partial<NodeRunData> & {
    /** Si se da, un botón para verlo en grande. */
    onExpand?: () => void;
    /** Si se da, un botón para preguntar a la IA por el error. */
    onExplain?: () => void;
    /** Si el error es de un campo, cuál y cómo llegar a él: no hace falta la IA para eso. */
    fix?: { label: string; go: () => void };
}) {
    const response = asResponse(output);
    const views = viewsOf(input, output, response);
    const [picked, setPicked] = useState<string>();
    const [formatted, setFormatted] = useState(true);
    const [wrap, setWrap] = useState(false);
    const [asPage, setAsPage] = useState(false);
    const view = views.find((v) => v.id === picked) ?? views[0];
    const code = view && 'text' in view ? view : null;
    // Solo el cuerpo de una respuesta en HTML se puede ver como página.
    const isPage = view?.id === 'body' && code?.lang === 'HTML';
    const page = isPage && asPage;
    const shown = useMemo(
        () => (code && formatted ? pretty(code.text, code.lang) : (code?.text ?? '')),
        [code?.text, code?.lang, formatted]
    );

    if (!view && !error) return null;

    const copy = () =>
        navigator.clipboard
            .writeText(code ? shown : view && 'pairs' in view ? view.pairs.map((p) => p.join(': ')).join('\n') : '')
            .then(
                () => toast.success('Copiado'),
                () => toast.error('No se pudo copiar')
            );

    return (
        <div className="@container flex h-full min-h-0 flex-col">
            {error && (
                <div
                    role="alert"
                    // Respeta los saltos de línea: un error de un script trae las últimas líneas de su traza.
                    className="m-2 max-h-56 shrink-0 overflow-auto rounded-md bg-destructive/10 p-2 text-xs wrap-break-word whitespace-pre-wrap text-destructive"
                >
                    {error}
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
            {view && (
                <Tabs value={view.id} onValueChange={setPicked} className="min-h-0 flex-1 gap-0">
                    <div className="flex h-8 shrink-0 border-b">
                        <ScrollRow className="gap-1 pr-1 pl-2">
                            <TabsList variant="line" className={LINE_TABS}>
                                {views.map((v) => (
                                    <TabsTrigger key={v.id} value={v.id} className={LINE_TAB}>
                                        {v.label}
                                    </TabsTrigger>
                                ))}
                            </TabsList>
                            <div className="flex-1" />
                            {response && (
                                <Summary
                                    response={response}
                                    lang={view.id === 'body' ? code?.lang : undefined}
                                    text={view.id === 'body' ? code?.text : undefined}
                                />
                            )}
                            {isPage && (
                                <Tabs
                                    value={page ? 'page' : 'code'}
                                    onValueChange={(mode) => setAsPage(mode === 'page')}
                                >
                                    <TabsList className="h-6">
                                        <TabsTrigger value="code" className="px-2 text-xs">
                                            Código
                                        </TabsTrigger>
                                        <TabsTrigger value="page" className="px-2 text-xs">
                                            Página
                                        </TabsTrigger>
                                    </TabsList>
                                </Tabs>
                            )}
                            {!page && code && canFormat(code.lang) && (
                                <Tip text={formatted ? 'Ver tal cual llegó' : 'Sangrar'}>
                                    <Toggle
                                        size="xs"
                                        pressed={formatted}
                                        onPressedChange={setFormatted}
                                        aria-label="Sangrar"
                                    >
                                        <Braces />
                                    </Toggle>
                                </Tip>
                            )}
                            {!page && code && (
                                <Tip text="Ajustar las líneas largas">
                                    <Toggle
                                        size="xs"
                                        pressed={wrap}
                                        onPressedChange={setWrap}
                                        aria-label="Ajustar las líneas"
                                    >
                                        <WrapText />
                                    </Toggle>
                                </Tip>
                            )}
                            <Tip text="Copiar">
                                <Button variant="ghost" size="icon-xs" aria-label="Copiar" onClick={copy}>
                                    <Copy />
                                </Button>
                            </Tip>
                            {onExpand && (
                                <Tip text="Ver en grande">
                                    <Button
                                        variant="ghost"
                                        size="icon-xs"
                                        aria-label="Ver en grande"
                                        onClick={onExpand}
                                    >
                                        <Maximize2 />
                                    </Button>
                                </Tip>
                            )}
                        </ScrollRow>
                    </div>
                    {views.map((v) => (
                        <TabsContent key={v.id} value={v.id} className="min-h-0">
                            {'pairs' in v ? (
                                <Pairs pairs={v.pairs} />
                            ) : page ? (
                                <Page html={v.text} url={response?.url} />
                            ) : (
                                <CodeView value={shown} lang={v.lang} wrap={wrap} />
                            )}
                        </TabsContent>
                    ))}
                </Tabs>
            )}
        </div>
    );
}

/** Estado, tiempo, tipo y tamaño. Si el panel es estrecho, la fila se desplaza para verlo. */
function Summary({ response, lang, text }: { response: Response; lang?: string; text?: string }) {
    const status = response.statusCode;
    const parts = [
        response.durationMs !== undefined && duration(response.durationMs),
        lang,
        text !== undefined && bytes(text),
    ].filter(Boolean);
    return (
        <Tip text={response.url ?? ''}>
            <span className="mr-1 flex items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                {status !== undefined && (
                    <span className={cn('font-medium', status < 400 ? 'text-success' : 'text-destructive')}>
                        {status}
                    </span>
                )}
                {parts.join(' · ')}
            </span>
        </Tip>
    );
}

/** La página como se vería en el navegador, pero sin ejecutar nada (ver `core/preview.rs`). */
function Page({ html, url }: { html: string; url?: string }) {
    const [src, setSrc] = useState<string>();
    useEffect(() => {
        let current = true;
        api.system.preview(url ? withBase(html, url) : html).then(
            (next) => current && setSrc(next),
            (error) => toast.error('No se pudo mostrar la página', { description: errorMessage(error) })
        );
        return () => {
            current = false;
        };
    }, [html, url]);
    // Las páginas cuentan con un fondo blanco, aunque la app esté en oscuro.
    return src ? (
        <iframe
            title="La página que devolvió"
            src={src}
            sandbox=""
            referrerPolicy="no-referrer"
            className="size-full bg-white"
        />
    ) : null;
}

function Pairs({ pairs }: { pairs: [string, string][] }) {
    return (
        <dl className="grid h-full grid-cols-[minmax(8rem,max-content)_minmax(0,1fr)] content-start gap-x-4 overflow-auto px-3 py-2 font-mono text-xs leading-relaxed select-text">
            {pairs.map(([name, value]) => (
                <div key={name} className="contents">
                    <dt className="text-muted-foreground">{name}</dt>
                    <dd className="wrap-anywhere">{value}</dd>
                </div>
            ))}
        </dl>
    );
}
