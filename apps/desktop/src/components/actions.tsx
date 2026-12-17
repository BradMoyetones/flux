import type { ReactNode } from 'react';
import { Ellipsis, type LucideIcon } from 'lucide-react';
import { Button } from '@flux/ui/button';
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuItem,
    ContextMenuSeparator,
    ContextMenuShortcut,
    ContextMenuTrigger,
} from '@flux/ui/context-menu';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuShortcut,
    DropdownMenuTrigger,
} from '@flux/ui/dropdown-menu';

/** Lo que se puede hacer con un objeto. La misma lista va en su menú ⋯ y en su clic derecho. */
export type Action =
    | '-'
    | { label: string; icon?: LucideIcon; keys?: string; destructive?: boolean; disabled?: boolean; run: () => void };

const variant = (action: Exclude<Action, '-'>) => (action.destructive ? 'destructive' : 'default');

export function ActionsMenu({
    actions,
    label,
    children,
    align = 'end',
}: {
    actions: Action[];
    label: string;
    /** El botón que lo abre. Por defecto, ⋯. */
    children?: ReactNode;
    align?: 'start' | 'end';
}) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                {children ?? (
                    <Button variant="ghost" size="icon-sm" aria-label={label}>
                        <Ellipsis />
                    </Button>
                )}
            </DropdownMenuTrigger>
            <DropdownMenuContent align={align} className="w-auto min-w-52">
                {actions.map((action, i) =>
                    action === '-' ? (
                        <DropdownMenuSeparator key={i} />
                    ) : (
                        <DropdownMenuItem
                            key={i}
                            variant={variant(action)}
                            disabled={action.disabled}
                            onSelect={action.run}
                        >
                            {action.icon && <action.icon />}
                            {action.label}
                            {action.keys && <DropdownMenuShortcut>{action.keys}</DropdownMenuShortcut>}
                        </DropdownMenuItem>
                    )
                )}
            </DropdownMenuContent>
        </DropdownMenu>
    );
}

export function ActionsContextMenu({ actions, children }: { actions: Action[]; children: ReactNode }) {
    return (
        <ContextMenu>
            <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
            <ContextMenuContent className="min-w-52">
                {actions.map((action, i) =>
                    action === '-' ? (
                        <ContextMenuSeparator key={i} />
                    ) : (
                        <ContextMenuItem
                            key={i}
                            variant={variant(action)}
                            disabled={action.disabled}
                            onSelect={action.run}
                        >
                            {action.icon && <action.icon />}
                            {action.label}
                            {action.keys && <ContextMenuShortcut>{action.keys}</ContextMenuShortcut>}
                        </ContextMenuItem>
                    )
                )}
            </ContextMenuContent>
        </ContextMenu>
    );
}
