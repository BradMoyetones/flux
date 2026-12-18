import { useState } from 'react';
import { ChevronRight, ChevronsUpDown, Settings2 } from 'lucide-react';
import { cn } from 'cn';
import type { AiConfig, AiEffort, AiProvider } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@flux/ui/command';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@flux/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@flux/ui/popover';
import {
    chosenEffort,
    EFFORT_LABELS,
    effortLevels,
    modelSections,
    providerInfo,
    visibleSections,
} from '../../core/providers';
import { useModels } from '../../stores/models-store';
import { EffortMenu } from './effort-picker';
import { ProviderLogo } from './provider-logo';

/**
 * Elegir modelo: los recomendados arriba. Con muchos (OpenRouter tiene cientos) se busca, y solo se
 * pintan los primeros que coinciden. Con `onProvider`, también se cambia de proveedor sin ir a Ajustes,
 * y con `onEffort`, cuánto piensa el modelo (si lo admite).
 */
export function ModelPicker({
    config,
    ready,
    value,
    onChange,
    variant = 'outline',
    className,
    providers,
    onProvider,
    onSettings,
    onEffort,
}: {
    config: AiConfig;
    /** Ya se puede hablar con el proveedor: sin eso no hay lista que pedir. */
    ready: boolean;
    value: string | undefined;
    onChange: (model: string) => void;
    variant?: 'outline' | 'ghost';
    className?: string;
    /** Los proveedores entre los que se puede cambiar: los que ya están listos. */
    providers?: AiProvider[];
    onProvider?: (provider: AiProvider) => void;
    /** Un acceso a Ajustes › IA, junto a los proveedores. */
    onSettings?: () => void;
    onEffort?: (effort: AiEffort | undefined) => void;
}) {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const { models, loading, error } = useModels(config, ready);
    const sections = modelSections(config.provider, models);
    const all = sections.flatMap((section) => section.models);
    const current = all.find((m) => m.id === value);
    const label = current?.label ?? value ?? (loading ? 'Cargando modelos…' : 'Elige un modelo');
    const levels = onEffort ? effortLevels(config.provider, current) : [];
    const effort = levels.length ? chosenEffort(config, current) : undefined;
    // Solo se calcula y se pinta con el selector abierto.
    const visible = open ? visibleSections(sections, query) : null;

    const pick = (model: string) => {
        onChange(model);
        setOpen(false);
    };

    return (
        <Popover
            open={open}
            onOpenChange={(next) => {
                setOpen(next);
                if (!next) setQuery('');
            }}
        >
            <PopoverTrigger asChild>
                <Button
                    variant={variant}
                    size="sm"
                    role="combobox"
                    aria-expanded={open}
                    aria-label="Modelo"
                    disabled={!ready}
                    className={cn('min-w-0 justify-start', className)}
                >
                    <ProviderLogo provider={config.provider} className="size-3.5" />
                    <span className="truncate">{label}</span>
                    {effort && <span className="shrink-0 opacity-70">· {EFFORT_LABELS[effort]}</span>}
                    <ChevronsUpDown className="ml-auto opacity-50" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-80 p-0">
                {(onProvider || levels.length > 0) && (
                    <div className="border-b p-1">
                        {onProvider && (
                            <ProviderMenu
                                current={config.provider}
                                providers={providers ?? [config.provider]}
                                onProvider={onProvider}
                                onSettings={
                                    onSettings &&
                                    (() => {
                                        setOpen(false);
                                        onSettings();
                                    })
                                }
                            />
                        )}
                        {onEffort && levels.length > 0 && (
                            <EffortMenu provider={config.provider} levels={levels} value={effort} onChange={onEffort} />
                        )}
                    </div>
                )}
                <Command shouldFilter={false}>
                    {all.length > 8 && (
                        <CommandInput placeholder="Buscar un modelo" value={query} onValueChange={setQuery} />
                    )}
                    <CommandList>
                        <CommandEmpty>
                            {error ?? (loading ? 'Cargando modelos…' : 'Ningún modelo coincide')}
                        </CommandEmpty>
                        {visible?.sections.map((section) => (
                            <CommandGroup key={section.title ?? ''} heading={section.title}>
                                {section.models.map((model) => (
                                    <CommandItem
                                        key={model.id}
                                        value={model.id}
                                        data-checked={model.id === value}
                                        onSelect={() => pick(model.id)}
                                    >
                                        <span className="min-w-0 flex-1 truncate">{model.label}</span>
                                        {model.note && (
                                            <span className="shrink-0 text-[11px] text-muted-foreground">
                                                {model.note}
                                            </span>
                                        )}
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        ))}
                        {!!visible?.hidden && (
                            <p className="px-3 py-2 text-xs text-muted-foreground">
                                Y {visible.hidden} más: escribe para encontrarlos.
                            </p>
                        )}
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}

/** El proveedor, como un submenú: se abre a un lado, con el logo de cada uno y el elegido marcado. */
function ProviderMenu({
    current,
    providers,
    onProvider,
    onSettings,
}: {
    current: AiProvider;
    providers: AiProvider[];
    onProvider: (provider: AiProvider) => void;
    onSettings?: () => void;
}) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="w-full justify-start font-normal">
                    <ProviderLogo provider={current} className="size-3.5" />
                    <span className="text-muted-foreground">Proveedor</span>
                    <span className="truncate">{providerInfo(current).label}</span>
                    <ChevronRight className="ml-auto opacity-50" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="start" className="min-w-52">
                <DropdownMenuLabel>Proveedor</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={current} onValueChange={(next) => onProvider(next as AiProvider)}>
                    {providers.map((provider) => (
                        <DropdownMenuRadioItem key={provider} value={provider}>
                            <ProviderLogo provider={provider} className="size-3.5" />
                            {providerInfo(provider).label}
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
                {onSettings && (
                    <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onSelect={onSettings}>
                            <Settings2 />
                            Keys y proveedores…
                        </DropdownMenuItem>
                    </>
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
