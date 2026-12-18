import { useState } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from 'cn';
import type { AiConfig } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@flux/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@flux/ui/popover';
import { modelSections } from '../../core/providers';
import { useModels } from '../../stores/models-store';
import { ProviderLogo } from './provider-logo';

/** Elegir modelo: los recomendados arriba. Con muchos (OpenRouter tiene cientos) se puede buscar. */
export function ModelPicker({
    config,
    ready,
    value,
    onChange,
    variant = 'outline',
    className,
}: {
    config: AiConfig;
    /** Ya se puede hablar con el proveedor: sin eso no hay lista que pedir. */
    ready: boolean;
    value: string | undefined;
    onChange: (model: string) => void;
    variant?: 'outline' | 'ghost';
    className?: string;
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
            <PopoverContent align="start" className="w-(--radix-popover-trigger-width) min-w-72 p-0">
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
                                        <span className="truncate">{model.label}</span>
                                        <span className="ml-auto truncate text-[11px] text-muted-foreground">
                                            {model.note ?? (model.label !== model.id && <span className="font-mono">{model.id}</span>)}
                                        </span>
                                        <Check className={cn('shrink-0', model.id === value ? 'opacity-100' : 'opacity-0')} />
                                    </CommandItem>
                                ))}
                            </CommandGroup>
                        ))}
                    </CommandList>
                </Command>
            </PopoverContent>
        </Popover>
    );
}
