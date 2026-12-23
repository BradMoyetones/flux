import { useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { CommandItem, CommandShortcut } from '@flux/ui/command';
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuTrigger } from '@flux/ui/dropdown-menu';

/** Una fila de un `Command` que abre un menú a un lado, con lo elegido a la derecha. */
export function SubmenuItem({
    icon,
    label,
    value,
    className,
    children,
}: {
    icon: ReactNode;
    label: string;
    value: string;
    /** Del menú que abre. */
    className?: string;
    children: ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const row = useRef<HTMLDivElement>(null);
    return (
        <DropdownMenu open={open} onOpenChange={setOpen}>
            <DropdownMenuTrigger asChild>
                {/* Con el ratón lo abre el menú; con el teclado, `onSelect`. */}
                <CommandItem ref={row} value={label} onSelect={() => setOpen(true)}>
                    {icon}
                    {label}
                    <CommandShortcut className="flex min-w-0 items-center gap-1 tracking-normal">
                        <span className="truncate">{value}</span>
                        <ChevronRight className="size-3.5" />
                    </CommandShortcut>
                </CommandItem>
            </DropdownMenuTrigger>
            <DropdownMenuContent
                side="right"
                align="start"
                className={className}
                aria-label={label}
                aria-labelledby={undefined}
                onCloseAutoFocus={(event) => {
                    // Las filas de un `Command` no reciben el foco: vuelve a donde se escribe o a la lista.
                    event.preventDefault();
                    const command = row.current?.closest<HTMLElement>('[cmdk-root]');
                    (command?.querySelector('input') ?? command)?.focus();
                }}
            >
                <DropdownMenuLabel>{label}</DropdownMenuLabel>
                {children}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
