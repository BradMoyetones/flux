import { Hand, SquarePen, Zap, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import type { AiMode } from '@flux/api';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuShortcut,
    DropdownMenuTrigger,
} from '@flux/ui/dropdown-menu';
import { InputGroupButton } from '@flux/ui/input-group';
import { useUserStore } from '@/shared/stores/user-store';
import { useTabId } from '@/shared/state/tab-context';
import { shortcutText } from '@/shared/shortcuts';
import { MODES } from '../../core/permissions';
import { setMode } from '../../stores/chat-actions';

const ICON: Record<AiMode, LucideIcon> = { manual: Hand, edits: SquarePen, auto: Zap };

/** Cuánto permiso pide el asistente. Autónomo se ve distinto: nada le va a frenar. */
export function ModePicker() {
    const tabId = useTabId();
    const mode = useUserStore((s) => s.ai.mode);
    const Icon = ICON[mode];
    const { label } = MODES.find((m) => m.id === mode)!;
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <InputGroupButton
                    size="xs"
                    variant="ghost"
                    aria-label={`Permisos: ${label}`}
                    title={`Permisos: ${label}`}
                    className={cn('font-normal', mode === 'auto' && 'text-primary hover:text-primary')}
                >
                    <Icon />
                    {/* En un panel estrecho queda el icono: el nombre lo dice el menú. */}
                    <span className="hidden @sm:inline">{label}</span>
                </InputGroupButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end" className="w-72">
                <DropdownMenuLabel className="flex items-center">
                    Permisos del asistente
                    <DropdownMenuShortcut>{shortcutText('assistantMode')}</DropdownMenuShortcut>
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup value={mode} onValueChange={(next) => setMode(tabId, next as AiMode)}>
                    {MODES.map(({ id, label, description }) => {
                        const Icon = ICON[id];
                        return (
                            <DropdownMenuRadioItem key={id} value={id} className="items-start">
                                <Icon className="mt-0.5" />
                                <span className="grid gap-0.5">
                                    {label}
                                    <span className="text-xs text-pretty text-muted-foreground">{description}</span>
                                </span>
                            </DropdownMenuRadioItem>
                        );
                    })}
                </DropdownMenuRadioGroup>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
