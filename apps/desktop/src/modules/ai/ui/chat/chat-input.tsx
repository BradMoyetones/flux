import { useEffect, useRef, useState } from 'react';
import { ArrowUp, AtSign, Square, X } from 'lucide-react';
import type { AiConfig } from '@flux/api';
import { Badge } from '@flux/ui/badge';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@flux/ui/command';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from '@flux/ui/input-group';
import { Popover, PopoverContent, PopoverTrigger } from '@flux/ui/popover';
import { Tip } from '@/components/tip';
import { useFlowStore } from '@/modules/flows/core/use-flow-store';
import { openSettings } from '@/modules/settings/ui/screens';
import { useUserStore } from '@/shared/stores/user-store';
import { useTabId } from '@/shared/state/tab-context';
import { chosenModel, effortLevels, PROVIDERS } from '../../core/providers';
import { mention, setDraft, stop, unmention } from '../../stores/chat-actions';
import { useChat } from '../../stores/chat-store';
import { isReady, useKeysStore } from '../../stores/keys-store';
import { useModels } from '../../stores/models-store';
import { EffortPicker } from '../components/effort-picker';
import { ModelPicker } from '../components/model-picker';

/** Lo que se escribe al asistente: texto, nodos como contexto y el modelo que contesta. */
export function ChatInput({ config, onSend }: { config: AiConfig; onSend: () => void }) {
    const tabId = useTabId();
    const draft = useChat((s) => s.draft);
    const running = useChat((s) => s.running);
    const focus = useChat((s) => s.focus);
    const field = useRef<HTMLTextAreaElement>(null);
    const updateAi = useUserStore((s) => s.updateAiConfig);
    const keys = useKeysStore();
    const model = chosenModel(config);
    const { models } = useModels(config, true);
    const levels = effortLevels(
        config.provider,
        models.find((m) => m.id === model)
    );

    useEffect(() => {
        if (focus) field.current?.focus();
    }, [focus]);

    const submit = () => {
        if (!running && draft.trim()) onSend();
    };

    return (
        <InputGroup className="bg-card">
            <Mentions />
            <InputGroupTextarea
                ref={field}
                value={draft}
                onChange={(e) => setDraft(tabId, e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        submit();
                    }
                }}
                placeholder="Pide un flujo, un cambio o una explicación"
                aria-label="Mensaje para el asistente"
                className="max-h-40 min-h-14 text-[13px]"
            />
            <InputGroupAddon align="block-end" className="gap-0.5">
                <MentionPicker />
                <ModelPicker
                    config={config}
                    ready
                    value={model}
                    onChange={(id) => updateAi({ models: { ...config.models, [config.provider]: id } })}
                    // Local no pide key: sale si ya se usó alguna vez.
                    providers={PROVIDERS.filter((p) =>
                        p.id === 'local' ? config.provider === 'local' || !!config.models.local : isReady(p.id, keys)
                    ).map((p) => p.id)}
                    onProvider={(provider) => updateAi({ provider })}
                    onSettings={() => openSettings('ai')}
                    variant="ghost"
                    className="h-6 max-w-52 px-1.5 text-xs font-normal text-muted-foreground"
                />
                {levels.length > 0 && (
                    <EffortPicker
                        config={config}
                        levels={levels}
                        onChange={(effort) => updateAi({ effort: { ...config.effort, [config.provider]: effort } })}
                        className="h-6 px-1.5 text-xs text-muted-foreground"
                    />
                )}
                <div className="flex-1" />
                <ContextUsage config={config} model={model} />
                {running ? (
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
                        disabled={!draft.trim()}
                        onClick={submit}
                    >
                        <ArrowUp />
                    </InputGroupButton>
                )}
            </InputGroupAddon>
        </InputGroup>
    );
}

/** Los nodos que van como contexto. Uno borrado del lienzo deja de salir. */
function Mentions() {
    const tabId = useTabId();
    const mentions = useChat((s) => s.mentions);
    const nodes = useFlowStore((s) => s.nodes);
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
    const nodes = useFlowStore((s) => s.nodes);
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
                                    <span className="ml-auto truncate font-mono text-[11px] text-muted-foreground">
                                        {node.data.name}
                                    </span>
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
        return <span className="px-1 text-[11px] text-muted-foreground tabular-nums">{thousands(tokens)} tokens</span>;
    }
    const share = Math.min(1, tokens / limit);
    const r = 7;
    const c = 2 * Math.PI * r;
    return (
        <Tip text={`Contexto usado: ${thousands(tokens)} de ${thousands(limit)} tokens`}>
            <span className="flex items-center gap-1 px-1 text-[11px] text-muted-foreground tabular-nums">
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
