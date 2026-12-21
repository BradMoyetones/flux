import { useId } from 'react';
import type { FlowInput } from '@flux/api';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { Switch } from '@flux/ui/switch';
import { inputProblem } from '../../core/inputs';
import { ExpressionInput } from '../../plugins/expression/expression-field';

/** Un valor para un dato de entrada, con el control de su tipo. */
export function ValueField({
    input,
    label,
    value,
    expressions = false,
    placeholder = input.type === 'number' ? 'Falta un número' : undefined,
    onChange,
}: {
    input: FlowInput;
    label: string;
    value: unknown;
    /** Se resuelve al ejecutar, así que acepta `{{ }}`. Lo que se responde a mano, no. */
    expressions?: boolean;
    placeholder?: string;
    onChange: (value: string | boolean) => void;
}) {
    const id = useId();
    const text = String(value ?? '');
    // Vacío no es un error todavía: lo que falta se dice en el propio hueco.
    const problem = text.trim() ? inputProblem(input, text) : undefined;
    return (
        <div className="space-y-1">
            <div className="flex min-h-7 items-center justify-between gap-3">
                <Label htmlFor={id} className="min-w-0 truncate text-[13px] font-normal text-muted-foreground">
                    {label}
                </Label>
                {input.type === 'toggle' ? (
                    <Switch id={id} checked={text === 'true'} onCheckedChange={onChange} />
                ) : expressions ? (
                    <ExpressionInput
                        id={id}
                        value={text}
                        placeholder={placeholder}
                        label={label}
                        invalid={!!problem}
                        onChange={onChange}
                        className="w-3/5 flex-none"
                    />
                ) : (
                    <Input
                        id={id}
                        value={text}
                        inputMode={input.type === 'number' ? 'decimal' : undefined}
                        placeholder={placeholder}
                        aria-invalid={!!problem}
                        aria-describedby={problem && `${id}-problem`}
                        onChange={(e) => onChange(e.target.value)}
                        className="w-3/5 shrink-0"
                    />
                )}
            </div>
            {problem && (
                <p id={`${id}-problem`} className="text-right text-[11px] leading-snug text-destructive">
                    {problem}
                </p>
            )}
        </div>
    );
}
