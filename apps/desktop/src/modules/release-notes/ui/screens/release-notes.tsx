import { isValidElement, useMemo, type ReactElement, type ReactNode } from 'react';
import { cn } from 'cn';
import { ArrowUpRight } from 'lucide-react';
import { Streamdown, type Components } from 'streamdown';
import latestNotes from '@releases/latest.md?raw';
import { Button } from '@flux/ui/button';
import { ScrollArea } from '@flux/ui/scroll-area';
import { APP_CONFIG } from '@/config/app';
import { useReleaseNotesStore } from '@/shared/contexts/release-notes-store';
import { longDate, parseNotes, slug } from '../../lib/notes';
import { CodeBlock } from '../components/code-block';
import { Toc } from '../components/toc';

// Fuera del componente: una función estable solo se llama al montar, no en cada render.
const focusOnMount = (element: HTMLElement | null) => element?.focus({ preventScroll: true });

/** Cada tipo de cambio, con su color. Las notas se escriben en inglés. */
const KIND: Record<string, string> = {
    new: 'bg-success',
    improved: 'bg-primary',
    fixed: 'bg-warning',
    security: 'bg-destructive',
};

function textOf(node: ReactNode): string {
    if (Array.isArray(node)) return node.map(textOf).join('');
    if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
    return typeof node === 'string' || typeof node === 'number' ? String(node) : '';
}

const MARKDOWN: Components = {
    h2: ({ children }) => (
        <h2
            id={slug(textOf(children))}
            className="mt-8 mb-2 scroll-mt-6 text-lg font-semibold tracking-tight text-foreground"
        >
            {children}
        </h2>
    ),
    h3: ({ children }) => {
        const id = slug(textOf(children));
        return (
            <h3 id={id} className="mt-5 mb-1.5 flex scroll-mt-6 items-center gap-2 font-semibold text-foreground">
                {KIND[id] && <span className={`size-2 rounded-full ${KIND[id]}`} aria-hidden />}
                {children}
            </h3>
        );
    },
    p: ({ children }) => <p className="my-3 text-pretty">{children}</p>,
    ul: ({ children }) => <ul className="my-3 list-disc space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ul>,
    ol: ({ children }) => (
        <ol className="my-3 list-decimal space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ol>
    ),
    li: ({ children }) => <li className="pl-1 text-pretty">{children}</li>,
    strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
    a: ({ children, href }) => (
        <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-foreground underline underline-offset-3"
        >
            {children}
        </a>
    ),
    code: ({ children }) => (
        <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">{children}</code>
    ),
    pre: ({ children }) => {
        const { className, children: code } = (children as ReactElement<{ className?: string; children?: ReactNode }>)
            .props;
        return <CodeBlock code={textOf(code).trimEnd()} language={className?.match(/language-(\S+)/)?.[1] ?? 'text'} />;
    },
};

export function ReleaseNotes() {
    // Las de una actualización que aún no está instalada, o las de esta versión.
    const raw = useReleaseNotesStore((s) => s.pendingNotes) ?? latestNotes;
    const notes = useMemo(() => parseNotes(raw), [raw]);

    return (
        // Con el foco dentro se lee con las flechas y la barra espaciadora nada más abrirse.
        <ScrollArea
            className="@container h-full bg-background"
            viewportProps={{
                ref: focusOnMount,
                tabIndex: -1,
                className: 'focus-visible:ring-0 motion-safe:scroll-smooth',
            }}
        >
            <div className="mx-auto flex max-w-4xl justify-center gap-10 px-6 pt-10 pb-16">
                <article className="max-w-2xl min-w-0 flex-1">
                    <p className="text-xs font-medium text-muted-foreground">
                        {[notes.version, notes.date && longDate(notes.date)].filter(Boolean).join(' · ')}
                    </p>
                    <h1 className="mt-1.5 text-3xl font-bold tracking-tight text-balance">{notes.title}</h1>
                    {notes.description && (
                        <p className="mt-2 text-base text-pretty text-muted-foreground">{notes.description}</p>
                    )}

                    {notes.highlights.length > 0 && (
                        <ul
                            className={cn(
                                'mt-6 grid gap-2',
                                // Con un número par van de dos en dos: cuatro no dejan una suelta.
                                notes.highlights.length % 2
                                    ? 'grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))]'
                                    : 'grid-cols-[repeat(auto-fit,minmax(min(100%,240px),1fr))]'
                            )}
                        >
                            {notes.highlights.map(({ title, text, to }) => {
                                const content = (
                                    <>
                                        <span className="font-medium">{title}</span>
                                        <span className="text-xs text-muted-foreground">{text}</span>
                                    </>
                                );
                                const box = 'flex h-full flex-col gap-1 rounded-lg border p-3 text-left';
                                return (
                                    <li key={title}>
                                        {to ? (
                                            <button
                                                type="button"
                                                onClick={() => document.getElementById(to)?.scrollIntoView()}
                                                className={`${box} w-full outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50`}
                                            >
                                                {content}
                                            </button>
                                        ) : (
                                            <div className={box}>{content}</div>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    )}

                    <div className="mt-8 cursor-text leading-relaxed text-foreground/80 select-text">
                        <Streamdown mode="static" controls={false} components={MARKDOWN}>
                            {notes.body}
                        </Streamdown>
                    </div>

                    <footer className="mt-10 border-t pt-4">
                        <Button variant="ghost" size="sm" asChild className="-ml-2 text-muted-foreground">
                            <a href={APP_CONFIG.getRepoUrl() + '/releases'} target="_blank" rel="noopener noreferrer">
                                Versiones anteriores
                                <ArrowUpRight />
                            </a>
                        </Button>
                    </footer>
                </article>

                {notes.headings.length > 1 && (
                    // El margen de abajo deja sitio al punto del índice: sin él, al final sobresale y crea scroll.
                    <aside className="sticky top-10 hidden max-h-[calc(100cqh-5rem)] w-52 shrink-0 self-start overflow-y-auto pb-1 @3xl:block">
                        <Toc headings={notes.headings} />
                    </aside>
                )}
            </div>
        </ScrollArea>
    );
}
