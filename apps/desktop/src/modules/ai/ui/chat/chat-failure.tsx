import { CircleAlert, KeyRound, Play, Plus, RotateCcw, Shuffle } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { Item, ItemContent, ItemDescription, ItemFooter, ItemMedia, ItemTitle } from '@flux/ui/item';
import { useFlowStoreApi } from '@/modules/flows/core/use-flow-store';
import { openSettings } from '@/modules/settings/ui/screens';
import { useTabId } from '@/shared/state/tab-context';
import type { FailureItem } from '../../core/transcript';
import { alternative, clear, retry, send } from '../../stores/chat-actions';
import { useChat, type ChatState } from '../../stores/chat-store';
import { useChatEnv } from './use-chat-env';

/** Es lo último que pasó y se puede hacer algo al respecto. Lo que cambió en el lienzo no cuenta. */
const isPending = (id: string) => (s: ChatState) =>
    !s.running && s.items.filter((item) => item.kind !== 'checkpoint').at(-1)?.id === id;

/** Por qué no contestó el modelo, con los botones para seguir desde ahí. */
export function Failure({ item }: { item: FailureItem }) {
    const tabId = useTabId();
    const env = useChatEnv();
    const flow = useFlowStoreApi();
    const pending = useChat(isPending(item.id));
    const other = pending ? alternative(tabId, item.reason) : undefined;
    const { reason } = item;
    // Con estas, repetir lo mismo da el mismo fallo.
    const repeats = ['quota', 'paid', 'model', 'tools', 'long'].includes(reason);

    return (
        <Item variant="outline" size="xs" className="items-start border-destructive/30 bg-destructive/5">
            <ItemMedia variant="icon" className="text-destructive">
                <CircleAlert />
            </ItemMedia>
            <ItemContent className="min-w-0">
                <ItemTitle>{item.title}</ItemTitle>
                <ItemDescription className="line-clamp-none text-pretty">{item.advice}</ItemDescription>
                {item.detail && (
                    <details className="mt-1 text-[11px] text-muted-foreground">
                        <summary className="w-fit cursor-default hover:text-foreground">
                            Lo que dijo el proveedor
                        </summary>
                        <p className="mt-1 max-h-32 overflow-y-auto break-words whitespace-pre-wrap select-text">
                            {item.detail}
                        </p>
                    </details>
                )}
            </ItemContent>
            {pending && (
                <ItemFooter className="flex-wrap justify-start gap-1.5 pl-6">
                    {!repeats && (
                        <Button size="xs" onClick={() => retry(tabId, env)}>
                            <RotateCcw />
                            Reintentar
                        </Button>
                    )}
                    {other && (
                        <Button
                            size="xs"
                            variant={repeats ? 'default' : 'outline'}
                            onClick={() => retry(tabId, env, other.id)}
                        >
                            <Shuffle />
                            Seguir con {other.label}
                        </Button>
                    )}
                    {reason === 'long' && (
                        <Button size="xs" onClick={() => clear(tabId, flow)}>
                            <Plus />
                            Nueva conversación
                        </Button>
                    )}
                    {(reason === 'key' || reason === 'paid') && (
                        <Button size="xs" variant="outline" onClick={() => openSettings('ai')}>
                            <KeyRound />
                            Abrir Ajustes › IA
                        </Button>
                    )}
                </ItemFooter>
            )}
        </Item>
    );
}

/** Se paró a medias por un límite: un clic y sigue. */
export function Resume({ id }: { id: string }) {
    const tabId = useTabId();
    const env = useChatEnv();
    if (!useChat(isPending(id))) return null;
    return (
        <Button size="xs" variant="outline" className="ml-5 self-start" onClick={() => send(tabId, env, 'Sigue')}>
            <Play />
            Que siga
        </Button>
    );
}
