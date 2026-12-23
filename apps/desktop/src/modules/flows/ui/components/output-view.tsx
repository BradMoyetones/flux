import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Braces, Copy, Download, Search, WrapText } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { api } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { Toggle } from '@flux/ui/toggle';
import { CodeView, matchesOf } from '@/components/code-view';
import { Tip } from '@/components/tip';
import { errorMessage } from '@/shared/utils/error-message';
import { canFormat, extensionOf, pretty, withBase } from '../../core/body';

export const copyText = (text: string) =>
    navigator.clipboard.writeText(text).then(
        () => toast.success('Copiado'),
        () => toast.error('No se pudo copiar')
    );

/** Un texto que devolvió un nodo: se busca en él, se sangra, se copia y se guarda en un archivo. */
export function OutputView({
    text,
    lang,
    name,
    file,
    page,
    actions,
}: {
    text: string;
    lang: string;
    /** Qué es: «respuesta», «salida»… Con ese nombre se guarda. */
    name: string;
    /** El texto es un archivo en base64: se guarda el archivo, con este nombre. */
    file?: string;
    /** Se puede ver como la página que es. `url`: de dónde salió. */
    page?: { url?: string };
    /** Más botones, al final de la barra. */
    actions?: ReactNode;
}) {
    const [formatted, setFormatted] = useState(true);
    const [wrap, setWrap] = useState(false);
    const [asPage, setAsPage] = useState(false);
    const [query, setQuery] = useState('');
    const [match, setMatch] = useState(0);
    const field = useRef<HTMLInputElement>(null);
    const shown = useMemo(() => (formatted ? pretty(text, lang) : text), [text, lang, formatted]);
    const found = useMemo(() => matchesOf(shown, query).length, [shown, query]);
    const isPage = !!page && asPage;

    const save = () =>
        (file
            ? api.system.saveFile(file, text, true)
            : api.system.saveFile(`${name}.${extensionOf(lang)}`, shown)
        ).then(
            (saved) => saved && toast.success('Guardado'),
            (e) => toast.error('No se pudo guardar', { description: errorMessage(e) })
        );

    if (!text) return <p className="p-3 text-xs text-muted-foreground">Llegó vacía.</p>;

    return (
        <div
            className="flex h-full min-h-0 flex-col"
            // En vez del buscador del editor, que abriría otra barra.
            onKeyDownCapture={(event) => {
                if (event.key.toLowerCase() !== 'f' || !(event.metaKey || event.ctrlKey) || isPage) return;
                event.preventDefault();
                event.stopPropagation();
                field.current?.focus();
                field.current?.select();
            }}
        >
            <div className="flex min-h-8 shrink-0 items-center gap-1.5 border-b pr-2 pl-3">
                {isPage ? (
                    <span className="flex-1" />
                ) : (
                    <>
                        <Search className="size-3.5 shrink-0 text-muted-foreground" />
                        <input
                            ref={field}
                            value={query}
                            onChange={(e) => {
                                setQuery(e.target.value);
                                setMatch(0);
                            }}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && found) {
                                    e.preventDefault();
                                    setMatch((match + (e.shiftKey ? found - 1 : 1)) % found);
                                }
                                if (e.key === 'Escape' && query) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setQuery('');
                                }
                            }}
                            placeholder={`Buscar en la ${name}`}
                            aria-label={`Buscar en la ${name}`}
                            spellCheck={false}
                            className="h-6 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/75"
                        />
                        {query && (
                            <span
                                role="status"
                                className="text-xs whitespace-nowrap text-muted-foreground tabular-nums"
                                title={found > 1 ? 'Intro va a la siguiente' : undefined}
                            >
                                {found > 1 ? `${match + 1} de ${found}` : found ? '1 resultado' : 'Sin resultados'}
                            </span>
                        )}
                    </>
                )}
                {page && (
                    <Tabs value={isPage ? 'page' : 'code'} onValueChange={(mode) => setAsPage(mode === 'page')}>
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
                {!isPage && canFormat(lang) && (
                    <Tip text={formatted ? 'Ver tal cual llegó' : 'Sangrar'}>
                        <Toggle size="xs" pressed={formatted} onPressedChange={setFormatted} aria-label="Sangrar">
                            <Braces />
                        </Toggle>
                    </Tip>
                )}
                {!isPage && (
                    <Tip text="Ajustar las líneas largas">
                        <Toggle size="xs" pressed={wrap} onPressedChange={setWrap} aria-label="Ajustar las líneas">
                            <WrapText />
                        </Toggle>
                    </Tip>
                )}
                <Tip text="Copiar todo">
                    <Button variant="ghost" size="icon-xs" aria-label="Copiar todo" onClick={() => copyText(shown)}>
                        <Copy />
                    </Button>
                </Tip>
                <Tip text="Guardar en un archivo">
                    <Button variant="ghost" size="icon-xs" aria-label="Guardar en un archivo" onClick={save}>
                        <Download />
                    </Button>
                </Tip>
                {actions}
            </div>
            <div className={cn('min-h-0 flex-1')}>
                {isPage ? (
                    <Page html={text} url={page.url} />
                ) : (
                    <CodeView value={shown} lang={lang} wrap={wrap} query={query} match={match} />
                )}
            </div>
        </div>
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
