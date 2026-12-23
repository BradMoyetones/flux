import { Gauge } from 'lucide-react';
import type { AiEffort, AiProvider } from '@flux/api';
import { DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from '@flux/ui/dropdown-menu';
import { defaultEffortLabel, EFFORT_LABELS } from '../../core/providers';
import { SubmenuItem } from './submenu-item';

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
        <SubmenuItem
            icon={<Gauge />}
            label="Esfuerzo"
            value={value ? EFFORT_LABELS[value] : defaultEffortLabel(provider)}
            className="w-60"
        >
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
        </SubmenuItem>
    );
}
