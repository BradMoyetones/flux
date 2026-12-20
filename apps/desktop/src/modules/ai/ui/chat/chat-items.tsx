import { memo, useState, type ReactNode } from 'react';
import { Streamdown, type Components } from 'streamdown';
import {
    AlertCircle,
    AtSign,
    Ban,
    Check,
    ChevronDown,
    ChevronRight,
    Info,
    RotateCcw,
    ShieldQuestion,
    Sparkles,
    Undo2,
} from 'lucide-react';
import { cn } from 'cn';
import { Badge } from '@flux/ui/badge';
import { Button } from '@flux/ui/button';
import { Spinner } from '@flux/ui/spinner';
import { CodeView } from '@/components/code-view';
import { Tip } from '@/components/tip';
import { snapshotOf } from '@/modules/flows/core/flow-document';
import { useFlowStore, useFlowStoreApi } from '@/modules/flows/core/use-flow-store';
import { useTabId } from '@/shared/state/tab-context';
import { shortcut } from '@/shared/utils/platform';
import type { ChatItem, ToolItem, ToolState } from '../../core/transcript';
import { answer, toggleCheckpoint } from '../../stores/chat-actions';

/** Un elemento de la conversación. Con `memo`, mientras llega texto solo se repinta el que cambia. */
export const ChatEntry = memo(function ChatEntry({ item }: { item: ChatItem }) {
    switch (item.kind) {
        case 'user':
            return <UserMessage item={item} />;
        case 'text':
            return <Markdown text={item.text} />;
        case 'thinking':
            return <Thinking item={item} />;
        case 'tool':
            return <ToolCard item={item} />;
        case 'checkpoint':
            return <Checkpoint item={item} />;
        case 'notice':
            return (
                <p
                    className={cn(
                        'flex items-start gap-1.5 text-xs',
                        item.tone === 'error' ? 'text-destructive' : 'text-muted-foreground'
                    )}
                >
                    {item.tone === 'error' ? (
                        <AlertCircle className="mt-px size-3.5 shrink-0" />
                    ) : (
                        <Info className="mt-px size-3.5 shrink-0" />
                    )}
                    <span className="text-pretty">{item.text}</span>
                </p>
            );
    }
});

function UserMessage({ item }: { item: Extract<ChatItem, { kind: 'user' }> }) {
    return (
        <div className="ml-8 self-end rounded-xl rounded-br-sm bg-muted px-3 py-2 whitespace-pre-wrap">
            {item.nodes.length > 0 && (
                <div className="mb-1 flex flex-wrap gap-1">
                    {item.nodes.map((name) => (
                        <Badge key={name} variant="outline" className="h-5 bg-background px-1.5 text-[11px]">
                            <AtSign className="size-3" />
                            {name}
                        </Badge>
                    ))}
                </div>
            )}
            {item.text}
        </div>
    );
}

const MARKDOWN: Components = {
    p: ({ children }) => <p className="mb-2 text-pretty last:mb-0">{children}</p>,
    ul: ({ children }) => (
        <ul className="mb-2 list-disc space-y-1 pl-5 marker:text-muted-foreground last:mb-0">{children}</ul>
    ),
    ol: ({ children }) => (
        <ol className="mb-2 list-decimal space-y-1 pl-5 marker:text-muted-foreground last:mb-0">{children}</ol>
    ),
    strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
    a: ({ children, href }) => (
        <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-3">
            {children}
        </a>
    ),
    code: ({ children }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px]">{children}</code>,
    pre: ({ children }) => (
        <pre className="mb-2 overflow-x-auto rounded-md border bg-muted/50 p-2 font-mono text-[12px] [&_code]:bg-transparent [&_code]:p-0">
            {children}
        </pre>
    ),
};

function Markdown({ text }: { text: string }) {
    return (
        <div className="leading-relaxed">
            <Streamdown controls={false} components={MARKDOWN}>
                {text}
            </Streamdown>
        </div>
    );
}

function Thinking({ item }: { item: Extract<ChatItem, { kind: 'thinking' }> }) {
    const [open, setOpen] = useState(false);
    if (item.ms === undefined) {
        // Mientras piensa se ve el final de lo que va pensando, no solo que está ocupado.
        return (
            <div className="text-xs text-muted-foreground">
                <p className="shimmer w-fit">Pensando…</p>
                {item.text && (
                    <p className="mt-1 line-clamp-3 border-l-2 pl-2.5 leading-relaxed text-pretty">
                        {item.text.slice(-220)}
                    </p>
                )}
            </div>
        );
    }
    const seconds = Math.max(1, Math.round(item.ms / 1000));
    return (
        <div className="text-xs text-muted-foreground">
            <button
                type="button"
                onClick={() => setOpen(!open)}
                className="flex items-center gap-1 hover:text-foreground"
            >
                <Sparkles className="size-3" />
                Pensó {seconds} s
                <ChevronDown className={cn('size-3 transition-transform', !open && '-rotate-90')} />
            </button>
            {open && item.text && (
                <p className="mt-1 border-l-2 pl-2.5 leading-relaxed whitespace-pre-wrap">{item.text}</p>
            )}
        </div>
    );
}

const TOOL_ICON: Record<ToolState, ReactNode> = {
    writing: <Spinner className="size-3.5 text-muted-foreground" />,
    running: <Spinner className="size-3.5 text-primary" />,
    approval: <ShieldQuestion className="size-3.5 text-primary" />,
    done: <Check className="size-3.5 text-success" />,
    error: <AlertCircle className="size-3.5 text-destructive" />,
    denied: <Ban className="size-3.5 text-muted-foreground" />,
};

const APPROVAL = {
    run: {
        title: '¿Lo pruebo de verdad?',
        detail: 'Este nodo actúa fuera de Flux: llamará a una web o enviará un mensaje.',
    },
    edit: {
        title: '¿Aplico este cambio?',
        detail: `Cambiará el lienzo. Puedes deshacerlo con ${shortcut('Z')}.`,
    },
};

/** Una llamada a una herramienta: qué hizo, con qué datos y qué devolvió. */
function ToolCard({ item }: { item: ToolItem }) {
    const tabId = useTabId();
    const [open, setOpen] = useState(false);
    const busy = item.state === 'writing' || item.state === 'running';
    const ask = item.state === 'approval' && item.approval ? APPROVAL[item.approval] : undefined;
    return (
        <div
            className={cn(
                'rounded-lg border bg-card text-xs',
                ask && 'border-primary/40 bg-primary/5',
                item.state === 'error' && 'border-destructive/30'
            )}
        >
            <button
                type="button"
                onClick={() => setOpen(!open)}
                className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
            >
                {TOOL_ICON[item.state]}
                <span className={cn('min-w-0 flex-1 truncate', busy && 'shimmer')}>{item.title}</span>
                <code className="shrink-0 font-mono text-[11px] text-muted-foreground">{item.name}</code>
                <ChevronRight
                    className={cn('size-3 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')}
                />
            </button>
            {item.diff && (
                <div className="mx-2.5 mb-2 overflow-hidden rounded-md border">
                    {item.diff.map((d) => (
                        <div
                            key={d.key}
                            className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)] border-b text-[12px] last:border-0"
                        >
                            <span className="truncate bg-muted/50 px-2 py-1 text-muted-foreground">{d.field}</span>
                            <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 px-2 py-1 break-all">
                                <span className="text-destructive line-through decoration-destructive/50">
                                    {d.before}
                                </span>
                                <span className="text-muted-foreground">→</span>
                                <span className="font-medium text-success">{d.after}</span>
                            </span>
                        </div>
                    ))}
                </div>
            )}
            {item.state === 'error' && item.result && (
                <p className="line-clamp-3 px-2.5 pb-2 pl-8 text-destructive">{item.result}</p>
            )}
            {ask && (
                <div className="px-2.5 pb-2.5 pl-8">
                    <p className="font-medium text-foreground">{ask.title}</p>
                    <p className="mb-2 text-muted-foreground">{ask.detail}</p>
                    <div className="flex flex-wrap gap-1.5">
                        <Button size="xs" onClick={() => answer(tabId, 'allow')} autoFocus>
                            Permitir
                        </Button>
                        <Button size="xs" variant="outline" onClick={() => answer(tabId, 'always')}>
                            Siempre en este flujo
                        </Button>
                        <Button size="xs" variant="ghost" onClick={() => answer(tabId, 'deny')}>
                            No
                        </Button>
                    </div>
                </div>
            )}
            {open && (item.input !== undefined || item.result) && (
                <div className="space-y-1.5 border-t px-2.5 py-2">
                    {item.input !== undefined && (
                        <>
                            <p className="text-[11px] text-muted-foreground">Entrada</p>
                            <CodeView
                                value={JSON.stringify(item.input, null, 2)}
                                lang="json"
                                wrap
                                className={cn('max-h-40 [&_.cm-editor]:max-h-[calc(10rem-2px)]', SMALL_CODE)}
                            />
                        </>
                    )}
                    {item.result && (
                        <>
                            <p className="text-[11px] text-muted-foreground">Resultado</p>
                            <CodeView
                                value={pretty(item.result)}
                                lang="json"
                                wrap
                                className={cn('max-h-48 [&_.cm-editor]:max-h-[calc(12rem-2px)]', SMALL_CODE)}
                            />
                        </>
                    )}
                </div>
            )}
        </div>
    );
}

// El editor no crece más que su caja: así tiene su propio scroll, sutil, dentro del chat.
const SMALL_CODE = 'h-auto rounded-md border [--code-bg:var(--card)] [&_.cm-scroller]:no-scrollbar';

function pretty(text: string): string {
    try {
        return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
        return text;
    }
}

/** Lo que cambió la IA en una vuelta, para quitarlo o volver a ponerlo de una vez. */
function Checkpoint({ item }: { item: Extract<ChatItem, { kind: 'checkpoint' }> }) {
    const flow = useFlowStoreApi();
    const current = useFlowStore(snapshotOf);
    const undone = current === item.before;
    const live = undone || current === item.after;
    const shown = item.changes.filter(Boolean);
    const summary = shown.length > 3 ? `${shown.slice(0, 3).join(' · ')} y ${shown.length - 3} más` : shown.join(' · ');
    const hint = !live
        ? 'Ya hubo otros cambios después: usa Deshacer en la barra'
        : undone
          ? 'Volver a poner los cambios'
          : 'Quitar todo lo que hizo la IA en esta respuesta';
    return (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-2.5 py-1.5 text-xs">
            <Sparkles className="size-3.5 shrink-0 text-primary" />
            <span className={cn('min-w-0 flex-1', undone && 'text-muted-foreground line-through')}>
                {summary || 'Cambios en el lienzo'}
            </span>
            {item.before && (
                <Tip text={hint} keys={live ? shortcut('Z') : undefined}>
                    <span>
                        <Button
                            size="xs"
                            variant="outline"
                            disabled={!live}
                            onClick={() => toggleCheckpoint(flow, item)}
                        >
                            {undone ? <RotateCcw /> : <Undo2 />}
                            {undone ? 'Rehacer' : 'Deshacer'}
                        </Button>
                    </span>
                </Tip>
            )}
        </div>
    );
}
