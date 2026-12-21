import { useEffect } from 'react';
import { create } from 'zustand';
import { ArrowUpRight } from 'lucide-react';
import { toast } from 'sonner';
import { api, type KeyValueRow, type WorkflowChoice } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { flowTabPath } from '@/shared/router/route-meta';
import { tabActions } from '@/shared/state/tabs';
import { errorMessage } from '@/shared/utils/error-message';
import { useFlowStore } from '../core/use-flow-store';
import { ValueField } from '../ui/components/value-field';
import type { CustomFieldProps } from './config-form';

/** `undefined` hasta saberlo. */
const useStore = create<{ choices?: WorkflowChoice[] }>(() => ({}));

let reading: Promise<void> | undefined;

/** Los flujos que hay. Se vuelven a leer al enseñar el campo: pueden haber cambiado en su pestaña. */
function useWorkflowChoices() {
    useEffect(() => {
        reading ??= api.workflows
            .choices()
            .then((choices) => useStore.setState({ choices }))
            .catch((e) => void toast.error('No se pudieron leer los flujos', { description: errorMessage(e) }))
            .finally(() => (reading = undefined));
    }, []);
    return useStore((s) => s.choices);
}

const rowsOf = (value: unknown) => (Array.isArray(value) ? (value as KeyValueRow[]) : []);

export function WorkflowField({ id, value, config, onChange }: CustomFieldProps) {
    const choices = useWorkflowChoices();
    const own = useFlowStore((s) => s.workflowId);
    const others = choices?.filter((c) => c.id !== own) ?? [];
    const chosen = others.find((c) => c.id === value);

    const pick = (workflowId: string) => {
        const next = others.find((c) => c.id === workflowId);
        if (!next) return;
        // Los datos que el otro también pide siguen valiendo.
        const inputs = rowsOf(config.inputs).filter((row) => next.inputs.some((input) => input.key === row.key));
        onChange({ workflowId, workflowName: next.name, inputs });
    };

    return (
        <>
            <div className="flex gap-1.5">
                <Select value={value} onValueChange={pick}>
                    <SelectTrigger id={id} className="min-w-0 flex-1">
                        <SelectValue placeholder="Elige un flujo" />
                    </SelectTrigger>
                    <SelectContent>
                        {value && !chosen && (
                            <SelectItem value={value}>{String(config.workflowName || value)}</SelectItem>
                        )}
                        {others.map((choice) => (
                            <SelectItem key={choice.id} value={choice.id}>
                                {choice.name}
                            </SelectItem>
                        ))}
                        {!others.length && (
                            <SelectItem value="none" disabled>
                                {choices ? 'No hay otros flujos' : 'Leyendo los flujos…'}
                            </SelectItem>
                        )}
                    </SelectContent>
                </Select>
                {chosen && (
                    <Button
                        variant="outline"
                        size="icon"
                        aria-label="Abrir ese flujo"
                        title="Abrir ese flujo"
                        onClick={() => tabActions.open(flowTabPath(chosen.path))}
                    >
                        <ArrowUpRight />
                    </Button>
                )}
            </div>
            {value && choices && !chosen && (
                <p role="alert" className="text-[11px] leading-snug text-destructive">
                    {value === own
                        ? 'Un flujo no puede ejecutarse a sí mismo.'
                        : 'No se encuentra: se borró, está dañado o su carpeta ya no está en Flux.'}
                </p>
            )}
        </>
    );
}

/** Lo que pide el flujo elegido. Lo que se deja vacío no se guarda: va con su valor por defecto. */
export function WorkflowInputsField({
    label,
    workflowId,
    rows,
    onChange,
}: {
    label: string;
    workflowId: unknown;
    rows: unknown;
    onChange: (rows: unknown[]) => void;
}) {
    const inputs = useWorkflowChoices()?.find((c) => c.id === workflowId)?.inputs;
    if (!inputs?.length) return null;

    const given: { key: string; value: unknown }[] = rowsOf(rows);
    const set = (key: string, value: string | boolean) => {
        const rest = given.filter((row) => row.key !== key);
        onChange(value === '' ? rest : [...rest, { key, value }]);
    };
    return (
        <div role="group" aria-label={label} className="flex flex-col gap-2">
            <span className="text-[13px] text-muted-foreground">{label}</span>
            {inputs.map((input) => {
                const value = given.find((row) => row.key === input.key)?.value;
                return (
                    <ValueField
                        key={input.key}
                        input={input}
                        label={input.key}
                        expressions
                        value={input.type === 'toggle' ? (value ?? input.default) : value}
                        placeholder={String(input.default ?? '') || undefined}
                        onChange={(next) => set(input.key, next)}
                    />
                );
            })}
            <p className="text-[11px] leading-snug text-muted-foreground">
                Puedes usar datos de este flujo, como {'{{nodo.total}}'}. Vacío usa el valor por defecto.
            </p>
        </div>
    );
}
