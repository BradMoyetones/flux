import { useCallback, useEffect, useState } from 'react';
import { History, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { api, type AiChatSummary } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Popover, PopoverContent, PopoverHeader, PopoverTitle, PopoverTrigger } from '@flux/ui/popover';
import { ActionsContextMenu, ActionsMenu, type Action } from '@/components/actions';
import { confirmAction } from '@/components/confirm-dialog';
import { Tip } from '@/components/tip';
import { useFlowStore, useFlowStoreApi } from '@/modules/flows/core/use-flow-store';
import { useTabId } from '@/shared/state/tab-context';
import { errorMessage } from '@/shared/utils/error-message';
import { ago } from '@/shared/utils/time';
import { deleteChat, openChat } from '../../stores/chat-actions';
import { useChat } from '../../stores/chat-store';

/** Las que se traen de cada vez: con cientos guardadas, la lista sigue abriendo al momento. */
const PAGE = 20;

/** Las conversaciones guardadas de este flujo: abrir una o borrarla. */
export function ChatHistory() {
    const tabId = useTabId();
    const flow = useFlowStoreApi();
    const workflowId = useFlowStore((s) => s.workflowId);
    const current = useChat((s) => s.chatId);
    const running = useChat((s) => s.running);
    const [open, setOpen] = useState(false);
    const [chats, setChats] = useState<AiChatSummary[]>();
    const [more, setMore] = useState(false);
    const [loading, setLoading] = useState(false);

    /** Desde `offset`: 0 empieza la lista de nuevo; si no, añade la página siguiente. */
    const load = useCallback(
        (offset: number) => {
            setLoading(true);
            api.ai.chats
                .list(workflowId, PAGE, offset)
                .then(
                    (page) => {
                        setChats((list) => (offset ? [...(list ?? []), ...page] : page));
                        setMore(page.length === PAGE);
                    },
                    () => {
                        if (!offset) setChats([]);
                        setMore(false);
                    }
                )
                .finally(() => setLoading(false));
        },
        [workflowId]
    );

    // Se lee al abrir: así sale también la que se acaba de guardar.
    useEffect(() => {
        if (open) load(0);
    }, [open, load]);

    const pick = (chat: AiChatSummary) => {
        setOpen(false);
        if (chat.id !== current) void openChat(tabId, chat.id, flow);
    };

    const remove = async (chat: AiChatSummary) => {
        const ok = await confirmAction({
            title: 'Eliminar la conversación',
            message: `«${chat.title}» se borra de este flujo. Lo que hizo en el lienzo se queda.`,
            action: 'Eliminar',
        });
        if (!ok) return;
        try {
            await deleteChat(tabId, chat.id, flow);
            setChats((list) => list?.filter((c) => c.id !== chat.id));
        } catch (error) {
            toast.error('No se pudo eliminar la conversación', { description: errorMessage(error) });
        }
    };

    const actionsOf = (chat: AiChatSummary): Action[] => [
        {
            label: 'Eliminar',
            icon: Trash2,
            destructive: true,
            disabled: running && chat.id === current,
            run: () => void remove(chat),
        },
    ];

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <Tip text="Conversaciones">
                <PopoverTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="Conversaciones de este flujo">
                        <History />
                    </Button>
                </PopoverTrigger>
            </Tip>
            <PopoverContent align="end" className="w-80 gap-1.5 p-1.5">
                <PopoverHeader className="px-1.5 pt-1">
                    <PopoverTitle>Conversaciones de este flujo</PopoverTitle>
                </PopoverHeader>
                {chats?.length === 0 && (
                    <p className="px-1.5 pb-1.5 text-xs text-muted-foreground">Aún no hay ninguna guardada.</p>
                )}
                <div className="flex max-h-80 flex-col gap-0.5 overflow-y-auto">
                    {chats?.map((chat) => (
                        <ActionsContextMenu key={chat.id} actions={actionsOf(chat)}>
                            <div
                                className={cn(
                                    'flex items-center gap-1 rounded-md pr-1 hover:bg-muted',
                                    chat.id === current && 'bg-muted'
                                )}
                            >
                                <button
                                    type="button"
                                    disabled={running}
                                    onClick={() => pick(chat)}
                                    className="flex min-w-0 flex-1 flex-col items-start rounded-md px-2 py-1.5 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
                                >
                                    <span className="w-full truncate">{chat.title || 'Sin título'}</span>
                                    <span className="text-xs text-muted-foreground">{ago(chat.updatedAt)}</span>
                                </button>
                                <ActionsMenu label={`Acciones de «${chat.title}»`} actions={actionsOf(chat)} />
                            </div>
                        </ActionsContextMenu>
                    ))}
                    {more && (
                        <Button
                            variant="ghost"
                            size="sm"
                            className="shrink-0 text-muted-foreground"
                            disabled={loading}
                            onClick={() => load(chats?.length ?? 0)}
                        >
                            {loading ? 'Cargando…' : 'Mostrar más'}
                        </Button>
                    )}
                </div>
            </PopoverContent>
        </Popover>
    );
}
