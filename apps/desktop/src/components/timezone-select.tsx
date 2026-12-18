import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@flux/ui/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@flux/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@flux/ui/popover';
import { useTimezones } from '@/shared/hooks/use-timezones';

/** Las que se pintan a la vez: hay unas 600 y pintarlas todas hacía pesado abrir Ajustes. */
const SHOWN = 60;

/** Elegir zona horaria buscando: la lista solo se pide y se pinta con el selector abierto. */
export function TimezoneSelect({
    value,
    onChange,
    className,
}: {
    value: string;
    onChange: (timezone: string) => void;
    className?: string;
}) {
    const [open, setOpen] = useState(false);
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <Button
                    variant="outline"
                    size="sm"
                    role="combobox"
                    aria-expanded={open}
                    aria-label="Zona horaria"
                    className={cn('w-full justify-between font-normal', className)}
                >
                    <span className="truncate">{value}</span>
                    <ChevronDown className="text-muted-foreground" />
                </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-0">
                {open && (
                    <Timezones
                        value={value}
                        onPick={(timezone) => {
                            onChange(timezone);
                            setOpen(false);
                        }}
                    />
                )}
            </PopoverContent>
        </Popover>
    );
}

function Timezones({ value, onPick }: { value: string; onPick: (timezone: string) => void }) {
    const timezones = useTimezones();
    const [query, setQuery] = useState('');
    const terms = query.trim().toLowerCase().replace(/\s+/g, '_');
    // Sin buscar, la elegida va arriba para verla al abrir.
    const list = terms
        ? timezones.filter((timezone) => timezone.toLowerCase().includes(terms))
        : [value, ...timezones.filter((timezone) => timezone !== value)];
    const shown = list.slice(0, SHOWN);

    return (
        <Command shouldFilter={false}>
            <CommandInput placeholder="Buscar una ciudad o zona" value={query} onValueChange={setQuery} />
            <CommandList>
                <CommandEmpty>{timezones.length ? 'Ninguna zona coincide' : 'Cargando…'}</CommandEmpty>
                {shown.map((timezone) => (
                    <CommandItem
                        key={timezone}
                        value={timezone}
                        data-checked={timezone === value}
                        onSelect={() => onPick(timezone)}
                    >
                        <span className="min-w-0 flex-1 truncate">{timezone.replaceAll('_', ' ')}</span>
                    </CommandItem>
                ))}
                {list.length > shown.length && (
                    <p className="px-3 py-2 text-xs text-muted-foreground">
                        Y {list.length - shown.length} más: escribe para encontrarlas.
                    </p>
                )}
            </CommandList>
        </Command>
    );
}
