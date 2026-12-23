import { memo, useState, type ReactNode } from 'react';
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
import { CopyButton } from '@/components/copy-button';
import { Markdown } from '@/components/markdown';
import { Tip } from '@/components/tip';
import { snapshotOf } from '@/modules/flows/core/flow-document';
import { useFlowStore, useFlowStoreApi } from '@/modules/flows/core/use-flow-store';
import { useTabId } from '@/shared/state/tab-context';
import { shortcutText } from '@/shared/shortcuts';
import type { ApprovalKind } from '../../core/tools';
import type { ChatItem, ToolItem, ToolState } from '../../core/transcript';
import { answer, checkpointMove, toggleCheckpoint } from '../../stores/chat-actions';
import { Failure, Resume } from './chat-failure';

/** Un elemento de la conversación. Con `memo`, mientras llega texto solo se repinta el que cambia. */
export const ChatEntry = memo(function ChatEntry({ item }: { item: ChatItem }) {
    switch (item.kind) {
        case 'user':
            return <UserMessage item={item} />;
        case 'text':
            return (
                <div className="group/message relative">
                    <Markdown text={item.text} />
                    <CopyButton label="Copiar la respuesta" text={() => item.text} className={COPY} />
                </div>
            );
        case 'thinking':
            return <Thinking item={item} />;
        case 'tool':
            return <ToolCard item={item} />;
        case 'checkpoint':
            return <Checkpoint item={item} />;
        case 'failure':
            return <Failure item={item} />;
        case 'notice':
            return (
                <>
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
                    {item.resume && <Resume id={item.id} />}
                </>
            );
    }
});

/** El botón de copiar un mensaje entero: solo se ve al pasar por él o al llegar con el teclado. */
const COPY =
    'absolute right-0 bottom-0 bg-background text-muted-foreground opacity-0 group-hover/message:opacity-100 focus-visible:opacity-100';

/** A partir de aquí un mensaje se pliega. */
const LONG = { chars: 600, lines: 10 };

function UserMessage({ item }: { item: Extract<ChatItem, { kind: 'user' }> }) {
    const [open, setOpen] = useState(false);
    const long = item.text.length > LONG.chars || item.text.split('\n').length > LONG.lines;
    return (
        <div className="group/message relative ml-8 self-end rounded-xl rounded-br-sm bg-muted px-3 py-2">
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
            <div className={cn('wrap-anywhere whitespace-pre-wrap', long && !open && 'line-clamp-10')}>{item.text}</div>
            {long && (
                <Button
                    variant="link"
                    size="xs"
                    className="h-auto px-0 pt-1"
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                >
                    {open ? 'Ver menos' : 'Ver más'}
                </Button>
            )}
            <CopyButton label="Copiar el mensaje" text={() => item.text} className={cn(COPY, 'right-1 bottom-1')} />
        </div>
    );
}

function Thinking({ item }: { item: Extract<ChatItem, { kind: 'thinking' }> }) {
    const [open, setOpen] = useState(false);
    if (item.ms === undefined) {
        // Mientras piensa se ve lo último que va pensando: el texto crece hacia arriba y se corta por ahí.
        return (
            <div className="text-xs text-muted-foreground">
                <p className="shimmer w-fit">Pensando…</p>
                {item.text && (
                    <div className="mt-1 flex max-h-28 flex-col justify-end overflow-hidden border-l-2 pl-2.5">
                        <Markdown text={item.text} />
                    </div>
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
                aria-expanded={open}
                className="flex items-center gap-1 hover:text-foreground"
            >
                <Sparkles className="size-3" />
                Pensó {seconds} s
                <ChevronDown className={cn('size-3 transition-transform', !open && '-rotate-90')} />
            </button>
            {open && item.text && <Markdown text={item.text} className="mt-1 border-l-2 pl-2.5" />}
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

/** `always`: el mismo permiso para lo que queda de esta conversación. */
const APPROVAL: Record<ApprovalKind, { title: string; detail: string; always: string }> = {
    edit: {
        title: '¿Sigo con esto?',
        detail: `Cambiará el lienzo. Puedes deshacerlo con ${shortcutText('undo')}.`,
        always: 'Siempre los cambios',
    },
    run: {
        title: '¿Lo ejecuto de verdad?',
        detail: 'Actúa fuera de Flux: llamará a una web o enviará un mensaje.',
        always: 'Siempre ejecutar',
    },
    code: {
        title: '¿Ejecuto este código en tu equipo?',
        detail: 'Tendrá los mismos permisos que tu usuario: puede leer y cambiar tus archivos y conectarse a internet.',
        always: '',
    },
    app: {
        title: '¿Sigo con esto?',
        detail: `No se deshace con ${shortcutText('undo')}.`,
        always: 'Siempre esto',
    },
};

/** Una llamada a una herramienta: qué hizo, con qué datos y qué devolvió. */
function ToolCard({ item }: { item: ToolItem }) {
    const tabId = useTabId();
    const [open, setOpen] = useState(false);
    const busy = item.state === 'writing' || item.state === 'running';
    const approval = item.state === 'approval' ? item.approval : undefined;
    const ask = approval && APPROVAL[approval.kind];
    const diff = item.diff ?? approval?.diff;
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
                <ChevronRight
                    className={cn('size-3 shrink-0 text-muted-foreground transition-transform', open && 'rotate-90')}
                />
            </button>
            {!!diff?.length && (
                <div className="mx-2.5 mb-2 overflow-hidden rounded-md border">
                    {diff.map((d) => (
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
            {approval?.blocks?.map(({ title, lang, text }, i) => (
                <div key={i} className="mx-2.5 mb-2">
                    <p className="mb-1 text-[11px] text-muted-foreground">{title}</p>
                    <CodeView
                        value={text}
                        lang={lang}
                        wrap
                        className={cn('max-h-72 [&_.cm-editor]:max-h-[calc(18rem-2px)]', SMALL_CODE)}
                    />
                </div>
            ))}
            {ask && (
                <div className="px-2.5 pb-2.5">
                    <p className="font-medium text-foreground">{ask.title}</p>
                    <p className="mb-2 text-pretty text-muted-foreground">
                        {/* Lo que puede hacer un código se avisa siempre. */}
                        {approval.kind === 'code' && `${ask.detail} `}
                        {approval.detail ?? (approval.kind !== 'code' && ask.detail)}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                        <Button size="xs" onClick={() => answer(tabId, 'allow')} autoFocus>
                            Permitir
                        </Button>
                        {/* Un código distinto se mira cada vez: para no verlo está el modo autónomo. */}
                        {approval.kind !== 'code' && (
                            <Button size="xs" variant="outline" onClick={() => answer(tabId, 'always')}>
                                {ask.always}
                            </Button>
                        )}
                        <Button size="xs" variant="ghost" onClick={() => answer(tabId, 'deny')}>
                            No
                        </Button>
                    </div>
                </div>
            )}
            {open && (item.input !== undefined || item.result) && (
                <div className="space-y-1.5 border-t px-2.5 py-2">
                    <p className="text-[11px] text-muted-foreground">
                        Herramienta <code className="font-mono">{item.name}</code>
                    </p>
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
    const live = useFlowStore((s) => checkpointMove(s, item)) !== undefined;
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
                <Tip text={hint} keys={live ? shortcutText('undo') : undefined}>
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
