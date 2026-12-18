import { Gauge } from 'lucide-react';
import { cn } from 'cn';
import type { AiConfig, AiEffort } from '@flux/api';
import { Button } from '@flux/ui/button';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuLabel,
    DropdownMenuRadioGroup,
    DropdownMenuRadioItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@flux/ui/dropdown-menu';
import { Tip } from '@/components/tip';
import { defaultEffortLabel, EFFORT_LABELS } from '../../core/providers';

/** Radix no admite un valor vacío: así se guarda «sin elegir». */
const DEFAULT = 'default';

/** Cuánto piensa el modelo. Solo sale con los que lo admiten (ver `effortLevels`). */
export function EffortPicker({
    config,
    levels,
    onChange,
    className,
}: {
    config: AiConfig;
    levels: AiEffort[];
    onChange: (effort: AiEffort | undefined) => void;
    className?: string;
}) {
    const value = config.effort?.[config.provider];
    const current = value && levels.includes(value) ? value : undefined;
    const label = current ? EFFORT_LABELS[current] : 'Esfuerzo';

    return (
        <DropdownMenu>
            <Tip text="Cuánto piensa antes de responder">
                <DropdownMenuTrigger asChild>
                    <Button
                        variant="ghost"
                        size="xs"
                        aria-label={`Esfuerzo: ${label}`}
                        className={cn('font-normal', className)}
                    >
                        <Gauge />
                        {label}
                    </Button>
                </DropdownMenuTrigger>
            </Tip>
            <DropdownMenuContent align="start" side="top" className="w-60">
                <DropdownMenuLabel>Esfuerzo</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                    value={current ?? DEFAULT}
                    onValueChange={(next) => onChange(next === DEFAULT ? undefined : (next as AiEffort))}
                >
                    <DropdownMenuRadioItem value={DEFAULT}>{defaultEffortLabel(config.provider)}</DropdownMenuRadioItem>
                    {levels.map((level) => (
                        <DropdownMenuRadioItem key={level} value={level}>
                            {EFFORT_LABELS[level]}
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <p className="px-2 py-1.5 text-xs text-pretty text-muted-foreground">
                    {config.provider === 'claudeCode'
                        ? 'Menos esfuerzo: responde antes y gasta menos de tu plan.'
                        : 'Menos esfuerzo: responde antes y gasta menos tokens.'}
                </p>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
