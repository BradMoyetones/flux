import { useEffect, useRef, useState } from 'react';
import { ArrowUp, AtSign, Maximize2, Square, X } from 'lucide-react';
import type { AiConfig } from '@flux/api';
import { Badge } from '@flux/ui/badge';
import { Button } from '@flux/ui/button';
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
    CommandShortcut,
} from '@flux/ui/command';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@flux/ui/dialog';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@flux/ui/input-group';
import { Popover, PopoverContent, PopoverTrigger } from '@flux/ui/popover';
import { Textarea } from '@flux/ui/textarea';
import { Tip } from '@/components/tip';
import { useNodesContent } from '@/modules/flows/core/use-flow-store';
import { openSettings } from '@/modules/settings/ui/screens';
import { useUserStore } from '@/shared/stores/user-store';
import { useTabId } from '@/shared/state/tab-context';
import { shortcutText } from '@/shared/shortcuts';
import { isMac } from '@/shared/utils/platform';
import { nextMode } from '../../core/permissions';
import { chosenModel } from '../../core/providers';
import { mention, setDraft, setMode, stop, unmention } from '../../stores/chat-actions';
import { useChat } from '../../stores/chat-store';
import { readyProviders, useKeysStore } from '../../stores/keys-store';
import { useModels } from '../../stores/models-store';
import { ModelPicker } from '../components/model-picker';
import { ModePicker } from './mode-picker';

/** Lo que se escribe al asistente: texto, nodos como contexto y el modelo que contesta. */
export function ChatInput({ config, onSend }: { config: AiConfig; onSend: () => void }) {
    const updateAi = useUserStore((s) => s.updateAiConfig);
    const keys = useKeysStore();
    const model = chosenModel(config);

    return (
        // Sin nada escrito, el botón de enviar está apagado: eso no apaga la caja entera.
        <InputGroup className="bg-card has-disabled:bg-card has-disabled:opacity-100 dark:has-disabled:bg-input/30">
            <Mentions />
            <Draft onSend={onSend} />
            <InputGroupAddon align="block-end" className="@container min-w-0 gap-0.5">
                <MentionPicker />
                <ModelPicker
                    config={config}
                    ready
                    value={model}
                    onChange={(id) => updateAi({ models: { ...config.models, [config.provider]: id } })}
                    providers={readyProviders(config, keys)}
                    onProvider={(provider) => updateAi({ provider })}
                    onSettings={() => openSettings('ai')}
                    onEffort={(effort) => updateAi({ effort: { ...config.effort, [config.provider]: effort } })}
                    variant="ghost"
                    className="h-6 max-w-60 shrink px-1.5 text-xs font-normal text-muted-foreground"
                />
                <div className="flex-1" />
                <ContextUsage config={config} model={model} />
                <ModePicker />
                <WideDraft onSend={onSend} />
                <SendButton onSend={onSend} />
            </InputGroupAddon>
        </InputGroup>
    );
}

/** WebKit recorre todo el texto en cada tecla para corregirlo: en uno largo, escribir va a tirones. */
const SPELL_CHECKED = 2000;

/** El texto que se escribe. Aparte: cada tecla solo redibuja esto, no el selector de modelos ni los nodos. */
function Draft({ onSend }: { onSend: () => void }) {
    const tabId = useTabId();
    const draft = useChat((s) => s.draft);
    const running = useChat((s) => s.running);
    const focus = useChat((s) => s.focus);
    const field = useRef<HTMLTextAreaElement>(null);

    useEffect(() => {
        if (focus) field.current?.focus();
    }, [focus]);

    return (
        // Crece con lo escrito, hasta su máximo: la altura la da una copia del texto que no se ve.
        // WebKit aún no tiene `field-sizing`, y medir la caja en cada tecla movería la conversación.
        <div className="grid w-full grid-cols-1">
            <div
                aria-hidden
                className="invisible col-start-1 row-start-1 max-h-40 min-h-14 overflow-hidden px-2.5 py-2 text-[13px] wrap-break-word whitespace-pre-wrap md:text-sm"
            >
                {draft}{' '}
            </div>
            <InputGroupTextarea
                ref={field}
                value={draft}
                onChange={(e) => setDraft(tabId, e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Tab' && e.shiftKey) {
                        e.preventDefault();
                        setMode(tabId, nextMode(useUserStore.getState().ai.mode));
                    }
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        if (!running && draft.trim()) onSend();
                    }
                }}
                placeholder="Pide un flujo, un cambio o una explicación"
                aria-label="Mensaje para el asistente"
                spellCheck={draft.length < SPELL_CHECKED}
                className="col-start-1 row-start-1 h-full max-h-40 min-h-14 text-[13px]"
            />
        </div>
    );
}

/** El mismo texto en una ventana grande, para un encargo largo. Aquí Intro baja de línea. */
function WideDraft({ onSend }: { onSend: () => void }) {
    const tabId = useTabId();
    const [open, setOpen] = useState(false);
    const draft = useChat((s) => (open ? s.draft : ''));
    const running = useChat((s) => s.running);
    const field = useRef<HTMLTextAreaElement>(null);
    const ready = !running && !!draft.trim();
    const submit = () => {
        if (!ready) return;
        setOpen(false);
        onSend();
    };

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <Tip text="Ampliar">
                <InputGroupButton size="icon-xs" aria-label="Ampliar" onClick={() => setOpen(true)}>
                    <Maximize2 />
                </InputGroupButton>
            </Tip>
            <DialogContent
                className="grid h-[85vh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-3xl"
                onOpenAutoFocus={(e) => {
                    e.preventDefault();
                    field.current?.focus();
                    field.current?.setSelectionRange(draft.length, draft.length);
                }}
            >
                <DialogHeader>
                    <DialogTitle>Mensaje para el asistente</DialogTitle>
                    <DialogDescription>
                        Intro baja de línea y {shortcutText('sendWide')} lo envía. Si cierras, lo escrito se queda en el
                        chat.
                    </DialogDescription>
                </DialogHeader>
                <Textarea
                    ref={field}
                    value={draft}
                    onChange={(e) => setDraft(tabId, e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key !== 'Enter' || !(isMac() ? e.metaKey : e.ctrlKey)) return;
                        e.preventDefault();
                        submit();
                    }}
                    placeholder="Pide un flujo, un cambio o una explicación"
                    aria-label="Mensaje para el asistente"
                    spellCheck={draft.length < SPELL_CHECKED}
                    className="h-full resize-none leading-relaxed"
                />
                <DialogFooter className="items-center">
                    <span className="mr-auto text-xs text-muted-foreground tabular-nums">
                        {draft.length.toLocaleString('es')} caracteres
                    </span>
                    <Button disabled={!ready} onClick={submit}>
                        <ArrowUp />
                        Enviar
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}

function SendButton({ onSend }: { onSend: () => void }) {
    const tabId = useTabId();
    const running = useChat((s) => s.running);
    const empty = useChat((s) => !s.draft.trim());
    return running ? (
        <Tip text="Detener">
            <InputGroupButton
                size="icon-xs"
                variant="default"
                className="rounded-full"
                aria-label="Detener"
                onClick={() => stop(tabId)}
            >
                <Square className="fill-current" />
            </InputGroupButton>
        </Tip>
    ) : (
        <InputGroupButton
            size="icon-xs"
            variant="default"
            className="rounded-full"
            aria-label="Enviar"
            disabled={empty}
            onClick={onSend}
        >
            <ArrowUp />
        </InputGroupButton>
    );
}

/** Los nodos que van como contexto. Uno borrado del lienzo deja de salir. */
function Mentions() {
    const tabId = useTabId();
    const mentions = useChat((s) => s.mentions);
    const nodes = useNodesContent();
    const shown = mentions.flatMap((id) => nodes.find((n) => n.id === id) ?? []);
    if (!shown.length) return null;
    return (
        <InputGroupAddon align="block-start" className="flex-wrap gap-1">
            {shown.map((node) => (
                <Badge key={node.id} variant="outline" className="h-5 gap-0.5 bg-background pr-0.5 pl-1.5 text-[11px]">
                    <AtSign className="size-3" />
                    {node.data.name}
                    <button
                        type="button"
                        aria-label={`Quitar ${node.data.name}`}
                        className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground"
                        onClick={() => unmention(tabId, node.id)}
                    >
                        <X className="size-3" />
                    </button>
                </Badge>
            ))}
        </InputGroupAddon>
    );
}

function MentionPicker() {
    const tabId = useTabId();
    const [open, setOpen] = useState(false);
    const nodes = useNodesContent();
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <Tip text="Añadir un nodo como contexto">
                <PopoverTrigger asChild>
                    <InputGroupButton
                        size="icon-xs"
                        variant="ghost"
                        aria-label="Mencionar un nodo"
                        disabled={!nodes.length}
                    >
                        <AtSign />
                    </InputGroupButton>
                </PopoverTrigger>
            </Tip>
            <PopoverContent align="start" side="top" className="w-60 p-0">
                <Command>
                    <CommandInput placeholder="Buscar un nodo" />
                    <CommandList>
                        <CommandEmpty>Ningún nodo coincide</CommandEmpty>
                        <CommandGroup>
                            {nodes.map((node) => (
                                <CommandItem
                                    key={node.id}
                                    value={`${node.data.label} ${node.data.name}`}
                                    onSelect={() => {
                                        mention(tabId, node);
                                        setOpen(false);
                                    }}
                                >
                                    <span className="truncate">{node.data.label}</span>
                                    {/* CommandShortcut va a la derecha y oculta el check de shadcn, que aquí no aplica */}
                                    <CommandShortcut className="truncate font-mono text-[11px] tracking-normal">
                                        {node.data.name}
                                    </CommandShortcut>
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}

/** Cuánto de lo que cabe en el modelo ocupa ya la conversación, como el patrón Context de AI Elements. */
function ContextUsage({ config, model }: { config: AiConfig; model: string | undefined }) {
    const usage = useChat((s) => s.usage);
    const { models } = useModels(config, true);
    if (!usage) return null;
    const tokens = usage.input + usage.output;
    const limit = models.find((m) => m.id === model)?.context;
    const thousands = (n: number) => `${Math.round(n / 1000).toLocaleString('es')} mil`;
    if (!limit) {
        return (
            <span className="px-1 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums">
                {thousands(tokens)} tokens
            </span>
        );
    }
    const share = Math.min(1, tokens / limit);
    const r = 7;
    const c = 2 * Math.PI * r;
    return (
        <Tip text={`Contexto usado: ${thousands(tokens)} de ${thousands(limit)} tokens`}>
            <span className="flex shrink-0 items-center gap-1 px-1 text-[11px] whitespace-nowrap text-muted-foreground tabular-nums">
                <svg viewBox="0 0 18 18" className="size-4 -rotate-90" aria-hidden>
                    <circle cx="9" cy="9" r={r} fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="2" />
                    <circle
                        cx="9"
                        cy="9"
                        r={r}
                        fill="none"
                        stroke="var(--primary)"
                        strokeWidth="2"
                        strokeDasharray={c}
                        strokeDashoffset={c * (1 - Math.max(share, 0.02))}
                        strokeLinecap="round"
                    />
                </svg>
                {Math.max(1, Math.round(share * 100))} %
            </span>
        </Tip>
    );
}
