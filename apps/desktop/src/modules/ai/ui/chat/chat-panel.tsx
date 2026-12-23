import { startTransition, useDeferredValue, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowDown, KeyRound, Plus, Sparkles, X } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@flux/ui/empty';
import { ScrollArea } from '@flux/ui/scroll-area';
import { Spinner } from '@flux/ui/spinner';
import { Tip } from '@/components/tip';
import { useFlowStore, useFlowStoreApi } from '@/modules/flows/core/use-flow-store';
import { useEditor } from '@/modules/flows/ui/use-editor';
import { openSettings } from '@/modules/settings/ui/screens';
import { useUserStore } from '@/shared/stores/user-store';
import { useTabId } from '@/shared/state/tab-context';
import { shortcutText } from '@/shared/shortcuts';
import { providerInfo } from '../../core/providers';
import { showsProgress, type ChatItem } from '../../core/transcript';
import { clear, send, setDraft, focusChat, restoreLatest } from '../../stores/chat-actions';
import { useChat } from '../../stores/chat-store';
import { isReady, useKeysStore } from '../../stores/keys-store';
import { ChatHistory } from './chat-history';
import { ChatInput } from './chat-input';
import { ChatEntry } from './chat-items';
import { Progress } from './chat-progress';
import { useChatEnv } from './use-chat-env';

const STARTERS = [
    '¿Cómo funciona Flux? Qué nodos hay y cómo se crea un flujo',
    'Explícame qué hace este flujo',
    'Revisa por qué falla y arréglalo',
    'Cada mañana a las 9, pide los datos de ayer a una API y mándame un resumen',
];

/** La columna del asistente: la conversación de esta pestaña con el flujo abierto. */
export function ChatPanel() {
    const tabId = useTabId();
    const flow = useFlowStoreApi();
    const env = useChatEnv();
    const { toggleChat } = useEditor();
    const config = useUserStore((s) => s.ai);
    const ready = useKeysStore((s) => isReady(config.provider, s));
    const keysLoaded = useKeysStore((s) => s.loaded);
    const empty = useChat((s) => !s.items.length);
    const running = useChat((s) => s.running);
    const title = useChat((s) => s.title);
    const workflowId = useFlowStore((s) => (s.loaded ? s.workflowId : undefined));
    // Al abrir el flujo vuelve su última conversación.
    useEffect(() => {
        if (workflowId) void restoreLatest(tabId, workflowId, flow);
    }, [tabId, workflowId, flow]);

    useEffect(() => {
        if (!keysLoaded) useKeysStore.getState().load();
    }, [keysLoaded]);

    // Sigue al final mientras llega la respuesta, salvo que la persona haya subido a leer.
    const [following, setFollowing] = useState(true);
    // Otra conversación se abre por su final.
    const chatId = useChat((s) => s.chatId);
    useEffect(() => setFollowing(true), [chatId]);
    const onSend = () => {
        setFollowing(true);
        void send(tabId, env);
    };

    return (
        <div className="flex h-full flex-col bg-background">
            <div className="flex h-9 shrink-0 items-center gap-1 border-b pr-1 pl-3">
                <Sparkles className="size-4 shrink-0 text-primary" />
                <span className="min-w-0 flex-1 truncate font-medium" title={title}>
                    {title ?? 'Asistente'}
                </span>
                <ChatHistory />
                <Tip text="Nueva conversación">
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Nueva conversación"
                        disabled={running || empty}
                        onClick={() => clear(tabId, flow)}
                    >
                        <Plus />
                    </Button>
                </Tip>
                <Tip text="Cerrar" keys={shortcutText('assistant')}>
                    <Button variant="ghost" size="icon-sm" aria-label="Cerrar el asistente" onClick={toggleChat}>
                        <X />
                    </Button>
                </Tip>
            </div>

            {!keysLoaded ? (
                <div className="flex-1" />
            ) : !ready ? (
                <Empty className="flex-1">
                    <EmptyHeader>
                        <EmptyMedia variant="icon">
                            <KeyRound />
                        </EmptyMedia>
                        <EmptyTitle>Conecta un modelo</EmptyTitle>
                        <EmptyDescription>
                            Añade la clave de {providerInfo(config.provider).label} en Ajustes › IA. Se guarda en el
                            llavero del sistema y solo se envía al proveedor.
                        </EmptyDescription>
                    </EmptyHeader>
                    <EmptyContent>
                        <Button size="sm" onClick={() => openSettings('ai')}>
                            Abrir Ajustes › IA
                        </Button>
                    </EmptyContent>
                </Empty>
            ) : (
                <>
                    <Messages following={following} onFollow={setFollowing} />
                    <div className="shrink-0 p-2 pt-0">
                        <ChatInput config={config} onSend={onSend} />
                    </div>
                </>
            )}
        </div>
    );
}

/** Los mensajes que se pintan al abrir y, después, cada vez que se sube a leer. */
const PAGE = 6;
/** Lo que lleva quieta la vista cuando se da por parada. */
const SETTLED_MS = 100;

/**
 * El final de una conversación: entera tarda en montarse más de medio segundo. Lo anterior se añade al
 * subir, cuando queda menos de una pantalla por encima, y con la vista ya parada: WebKit la deja en
 * blanco si crece por arriba mientras se desplaza. `more`: queda conversación por añadir.
 */
function useTail(items: ChatItem[], scroller: RefObject<HTMLDivElement | null>) {
    const [first, setFirst] = useState<string>();
    const height = useRef(0);
    let start = items.findIndex((item) => item.id === first);
    if (start < 0 && items.length) {
        start = Math.max(0, items.length - PAGE);
        setFirst(items[start].id);
    }
    const next = start > 0 ? items[Math.max(0, start - PAGE)].id : undefined;
    useEffect(() => {
        const view = scroller.current;
        if (!next || !view) return;
        let timer: ReturnType<typeof setTimeout>;
        const settle = () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                if (view.scrollTop < view.clientHeight) startTransition(() => setFirst(next));
            }, SETTLED_MS);
        };
        view.addEventListener('scroll', settle, { passive: true });
        // Avisa también al empezar, y si el panel crece y deja de haber por dónde subir.
        const observer = new ResizeObserver(settle);
        observer.observe(view);
        return () => {
            clearTimeout(timer);
            view.removeEventListener('scroll', settle);
            observer.disconnect();
        };
    }, [next, scroller]);

    // Lo que se añade por arriba no mueve lo que se está viendo.
    useLayoutEffect(() => {
        const view = scroller.current;
        if (view && height.current) view.scrollTop += view.scrollHeight - height.current;
    }, [start, scroller]);
    useLayoutEffect(() => {
        height.current = scroller.current?.scrollHeight ?? 0;
    });
    return { shown: items.slice(Math.max(0, start)), more: start > 0 };
}

/** Todavía sin pintar, que no es lo mismo que vacía. */
const OPENING: ChatItem[] = [];

/** Lo hablado. Aparte del panel: cada trozo que llega solo redibuja esto, no la caja donde se escribe. */
function Messages({ following, onFollow }: { following: boolean; onFollow: (following: boolean) => void }) {
    const tabId = useTabId();
    const live = useChat((s) => s.items);
    // Al abrir se pinta primero el panel y enseguida lo hablado: así no espera a que esté todo.
    const items = useDeferredValue(live, OPENING);
    const running = useChat((s) => s.running);
    const scroller = useRef<HTMLDivElement>(null);
    const last = useRef({ scrollTop: 0, scrollHeight: 0, clientHeight: 0 });
    const { shown, more } = useTail(items, scroller);

    const toEnd = () => scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
    // Antes de pintar: si no, al abrir se ve un instante por el principio.
    useLayoutEffect(() => {
        if (following) toEnd();
    }, [items, running, following]);
    // También sin mensajes nuevos: el hueco mengua cuando crece la caja donde se escribe y, mientras
    // trabaja, el aviso de que tarda trae sus botones.
    useEffect(() => {
        const view = scroller.current;
        if (!following || !view) return;
        const observer = new ResizeObserver(toEnd);
        observer.observe(view);
        if (running && view.firstElementChild) observer.observe(view.firstElementChild);
        return () => observer.disconnect();
    }, [running, following]);

    return (
        <div className="relative min-h-0 flex-1">
            <ScrollArea
                className="h-full"
                viewportProps={{
                    ref: scroller,
                    // Sin mensajes, la portada ocupa todo el alto para centrarse.
                    className: items.length ? '[overflow-anchor:none]' : '[&>div]:h-full',
                    onScroll: (e) => {
                        const { scrollHeight, scrollTop, clientHeight } = e.currentTarget;
                        const { current: before } = last;
                        // Lejos del final también se queda al crecer algo de golpe: solo cuenta si se subió. Y si
                        // algo cambió de alto (se cierra un permiso, se abre el panel de abajo), no subió la persona.
                        const resized = scrollHeight !== before.scrollHeight || clientHeight !== before.clientHeight;
                        if (scrollHeight - scrollTop - clientHeight < 40) onFollow(true);
                        else if (!resized && scrollTop < before.scrollTop) onFollow(false);
                        last.current = { scrollTop, scrollHeight, clientHeight };
                    },
                }}
            >
                {items === OPENING && live.length > 0 ? null : items.length === 0 ? (
                    <div className="flex h-full flex-col gap-2 p-3">
                        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
                            <span className="grid size-10 place-items-center rounded-full bg-primary/10 text-primary">
                                <Sparkles className="size-5" />
                            </span>
                            <p className="font-medium">¿Qué quieres automatizar?</p>
                            <p className="text-xs text-pretty text-muted-foreground">
                                Describe la tarea y la armo aquí, con los nodos de Flux. Lo que haga se deshace con{' '}
                                {shortcutText('undo')}.
                            </p>
                        </div>
                        {STARTERS.map((starter) => (
                            <button
                                key={starter}
                                type="button"
                                onClick={() => {
                                    setDraft(tabId, starter);
                                    focusChat(tabId);
                                }}
                                className="rounded-lg border bg-card px-3 py-2 text-left text-xs hover:border-primary/40 hover:bg-primary/5"
                            >
                                {starter}
                            </button>
                        ))}
                    </div>
                ) : (
                    <div className="flex flex-col gap-2.5 p-3 text-[13px] select-text" aria-live="polite">
                        {more && (
                            <Spinner
                                aria-label="Hay mensajes anteriores"
                                className="mx-auto shrink-0 text-muted-foreground"
                            />
                        )}
                        {shown.map((item) => (
                            <div key={item.id} className="ai-in flex flex-col">
                                <ChatEntry item={item} />
                            </div>
                        ))}
                        {running && !showsProgress(items) && <Progress key={items.length} />}
                    </div>
                )}
            </ScrollArea>
            {!following && items.length > 0 && (
                <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Ir al final"
                    className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-background shadow-sm"
                    onClick={toEnd}
                >
                    <ArrowDown />
                </Button>
            )}
        </div>
    );
}
