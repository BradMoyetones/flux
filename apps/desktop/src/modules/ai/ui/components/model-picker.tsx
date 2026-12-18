import { useState } from 'react';
import { Check, ChevronsUpDown, Settings2 } from 'lucide-react';
import { cn } from 'cn';
import type { AiConfig, AiProvider } from '@flux/api';
import { Button } from '@flux/ui/button';
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
    CommandSeparator,
} from '@flux/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@flux/ui/popover';
import { modelSections, providerInfo } from '../../core/providers';
import { useModels } from '../../stores/models-store';
import { ProviderLogo } from './provider-logo';

/**
 * Elegir modelo: los recomendados arriba. Con muchos (OpenRouter tiene cientos) se puede buscar.
 * Con `providers`, también se cambia de proveedor sin ir a Ajustes.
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
}: {
    config: AiConfig;
    /** Ya se puede hablar con el proveedor: sin eso no hay lista que pedir. */
    ready: boolean;
    value: string | undefined;
    onChange: (model: string) => void;
    variant?: 'outline' | 'ghost';
    className?: string;
    /** Los proveedores entre los que se puede cambiar: los que ya tienen key. */
    providers?: AiProvider[];
    onProvider?: (provider: AiProvider) => void;
    /** Un acceso a Ajustes › IA al final de la lista. */
    onSettings?: () => void;
}) {
    const [open, setOpen] = useState(false);
    const { models, loading, error } = useModels(config, ready);
    const sections = modelSections(config.provider, models);
    const shown = sections.flatMap((section) => section.models);
    const current = shown.find((m) => m.id === value);
    const label = current?.label ?? value ?? (loading ? 'Cargando modelos…' : 'Elige un modelo');

    return (
        <Popover open={open} onOpenChange={setOpen}>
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
                    <ChevronsUpDown className="ml-auto opacity-50" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-80 p-0">
                {providers && providers.length > 1 && onProvider && (
                    <div role="radiogroup" aria-label="Proveedor" className="flex flex-wrap gap-1 border-b p-1.5">
                        {providers.map((provider) => (
                            <Button
                                key={provider}
                                role="radio"
                                aria-checked={provider === config.provider}
                                variant={provider === config.provider ? 'secondary' : 'ghost'}
                                size="xs"
                                onClick={() => onProvider(provider)}
                            >
                                <ProviderLogo provider={provider} className="size-3" />
                                {providerInfo(provider).label}
                            </Button>
                        ))}
                    </div>
                )}
                <Command>
                    {shown.length > 8 && <CommandInput placeholder="Buscar un modelo" />}
                    <CommandList>
                        <CommandEmpty>{error ?? (loading ? 'Cargando modelos…' : 'Ningún modelo coincide')}</CommandEmpty>
                        {sections.map((section) => (
                            <CommandGroup key={section.title ?? ''} heading={section.title}>
                                {section.models.map((model) => (
                                    <CommandItem
                                        key={model.id}
                                        value={`${model.label} ${model.id}`}
                                        onSelect={() => {
                                            onChange(model.id);
                                            setOpen(false);
                                        }}
                                    >
                                        <span className="min-w-0 flex-1 truncate">{model.label}</span>
                                        {model.note && (
                                            <span className="shrink-0 text-[11px] text-muted-foreground">{model.note}</span>
                                        )}
                                        <Check className={cn('shrink-0', model.id === value ? 'opacity-100' : 'opacity-0')} />
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        ))}
                        {onSettings && (
                            <>
                                <CommandSeparator />
                                <CommandGroup>
                                    <CommandItem
                                        value="keys y proveedores"
                                        onSelect={() => {
                                            setOpen(false);
                                            onSettings();
                                        }}
                                        className="text-muted-foreground"
                                    >
                                        <Settings2 />
                                        Keys y proveedores…
                                    </CommandItem>
                                </CommandGroup>
                            </>
                        )}
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}
