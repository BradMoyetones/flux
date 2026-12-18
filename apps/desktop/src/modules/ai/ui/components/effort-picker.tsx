import { ChevronRight, Gauge } from 'lucide-react';
import type { AiEffort, AiProvider } from '@flux/api';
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
import { defaultEffortLabel, EFFORT_LABELS } from '../../core/providers';

/** Radix no admite un valor vacío: así se guarda «sin elegir». */
const DEFAULT = 'default';

/** Cuánto piensa el modelo, como un submenú dentro del selector de modelo. */
export function EffortMenu({
    provider,
    levels,
    value,
    onChange,
}: {
    provider: AiProvider;
    /** Los que admite el modelo elegido (ver `effortLevels`). */
    levels: AiEffort[];
    value: AiEffort | undefined;
    onChange: (effort: AiEffort | undefined) => void;
}) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="w-full justify-start font-normal">
                    <Gauge className="size-3.5" />
                    <span className="text-muted-foreground">Esfuerzo</span>
                    <span className="truncate">{value ? EFFORT_LABELS[value] : defaultEffortLabel(provider)}</span>
                    <ChevronRight className="ml-auto opacity-50" />
                </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="right" align="start" className="w-60">
                <DropdownMenuLabel>Esfuerzo</DropdownMenuLabel>
                <DropdownMenuRadioGroup
                    value={value ?? DEFAULT}
                    onValueChange={(next) => onChange(next === DEFAULT ? undefined : (next as AiEffort))}
                >
                    <DropdownMenuRadioItem value={DEFAULT}>{defaultEffortLabel(provider)}</DropdownMenuRadioItem>
                    {levels.map((level) => (
                        <DropdownMenuRadioItem key={level} value={level}>
                            {EFFORT_LABELS[level]}
                        </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <p className="px-2 py-1.5 text-xs text-pretty text-muted-foreground">
                    {provider === 'claudeCode'
                        ? 'Menos esfuerzo: responde antes y gasta menos de tu plan.'
                        : 'Menos esfuerzo: responde antes y gasta menos tokens.'}
                </p>
            </DropdownMenuContent>
        </DropdownMenu>
    );
}
