import { Input } from '@flux/ui/input';
import { toInputKey } from '../../core/inputs';

/**
 * El nombre de un dato, tal como se escribe en las expresiones. Se aplica al salir o con Enter,
 * sin acentos ni espacios: a medio escribir rompería lo que ya lo usa.
 */
export function KeyInput({
    value,
    autoFocus,
    onChange,
}: {
    value: string;
    autoFocus: boolean;
    onChange: (key: string) => void;
}) {
    return (
        <Input
            defaultValue={value}
            autoFocus={autoFocus}
            aria-label={`Nombre de ${value}`}
            onFocus={(e) => e.target.select()}
            onBlur={(e) => {
                const key = toInputKey(e.target.value);
                e.target.value = value;
                if (key && key !== value) onChange(key);
            }}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className="min-w-0 flex-1 px-2 font-mono md:text-xs"
        />
    );
}
