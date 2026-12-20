import { useId, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { FlowInput } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@flux/ui/dialog';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { Switch } from '@flux/ui/switch';
import { freeInputKey, givenBy, inputProblem, inputValue, toInputKey } from '../../core/inputs';
import { useFlowStore, useFlowStoreApi } from '../../core/use-flow-store';
import { useEditor, useEditorLayout } from '../use-editor';

const TYPES: Record<FlowInput['type'], string> = { text: 'Texto', number: 'Número', toggle: 'Sí o no' };

/** Los datos que pide el flujo: cómo se llaman, de qué tipo son y cuánto valen si nadie dice otra cosa. */
export function FlowInputs() {
    const inputs = useFlowStore((s) => s.inputs);
    const setInputs = useFlowStore((s) => s.setInputs);
    const [added, setAdded] = useState<string>();

    const change = (index: number, patch: Partial<FlowInput>) =>
        setInputs(inputs.map((input, i) => (i === index ? { ...input, ...patch } : input)));
    const rename = (index: number, key: string) => {
        if (inputs.some((input, i) => i !== index && input.key === key)) {
            toast.error(`Ya hay otro dato llamado "${key}"`);
            return;
        }
        setInputs(
            inputs.map((input, i) => (i === index ? { ...input, key } : input)),
            { from: inputs[index].key, to: key }
        );
    };
    const add = () => {
        const key = freeInputKey(inputs);
        setAdded(key);
        setInputs([...inputs, { key, type: 'text', default: '' }]);
    };

    return (
        <div role="group" aria-label="Datos de entrada" className="flex flex-col gap-2">
            <div className="flex h-7 items-center justify-between">
                <span className="text-[13px] text-muted-foreground">Datos de entrada</span>
                <Button variant="ghost" size="xs" className="-mr-2" onClick={add}>
                    <Plus />
                    Añadir
                </Button>
            </div>
            {inputs.map((input, i) => (
                <div key={i} className="flex flex-col gap-1.5 rounded-md border p-1.5">
                    <div className="flex items-center gap-1">
                        <KeyInput
                            key={input.key}
                            value={input.key}
                            autoFocus={input.key === added}
                            onChange={(key) => rename(i, key)}
                        />
                        <Select
                            value={input.type}
                            onValueChange={(type) =>
                                change(i, { type: type as FlowInput['type'], default: type === 'toggle' ? false : '' })
                            }
                        >
                            <SelectTrigger aria-label={`Tipo de ${input.key}`} className="w-26 shrink-0">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {Object.entries(TYPES).map(([type, label]) => (
                                    <SelectItem key={type} value={type}>
                                        {label}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Button
                            variant="destructive"
                            size="icon-sm"
                            aria-label={`Quitar ${input.key}`}
                            onClick={() => setInputs(inputs.filter((_, other) => other !== i))}
                        >
                            <Trash2 />
                        </Button>
                    </div>
                    <ValueField
                        input={input}
                        label="Por defecto"
                        value={input.default}
                        placeholder={input.type === 'number' ? 'Sin valor' : 'Vacío'}
                        onChange={(value) => change(i, { default: value })}
                    />
                </div>
            ))}
            <p className="text-[11px] leading-snug text-muted-foreground">
                {inputs.length
                    ? `Se piden al ejecutar. En los nodos se escribe {{input.${inputs[0].key}}}.`
                    : 'Lo que el flujo pide antes de empezar, como una ciudad o una fecha.'}
            </p>
        </div>
    );
}

/** Se aplica al salir o con Enter: cambiarla también cambia las expresiones que la usan. */
function KeyInput({ value, autoFocus, onChange }: { value: string; autoFocus: boolean; onChange: (key: string) => void }) {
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

/** Un valor para un dato de entrada, con el control de su tipo. */
function ValueField({
    input,
    label,
    value,
    placeholder = input.type === 'number' ? 'Falta un número' : undefined,
    onChange,
}: {
    input: FlowInput;
    label: string;
    value: unknown;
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

/** Los datos con los que corre un horario: no hay nadie delante para darlos. */
export function ScheduleInputs({ id }: { id: string }) {
    const inputs = useFlowStore((s) => s.inputs);
    const node = useFlowStore((s) => s.nodes.find((n) => n.id === id));
    const { configure } = useEditor();
    if (!inputs.length || !node) return null;

    const given = givenBy(node);
    const set = (key: string, value: string | boolean) => {
        const { [key]: _, ...rest } = given;
        const next = value === '' ? rest : { ...rest, [key]: value };
        configure(id, { settings: { ...node.data.settings, inputs: next } });
    };
    return (
        <div role="group" aria-label="Datos de entrada" className="flex flex-col gap-2 border-t p-3">
            <span className="font-medium">Datos de entrada</span>
            {inputs.map((input) => {
                const byDefault = String(input.default ?? '');
                return (
                    <ValueField
                        key={input.key}
                        input={input}
                        label={input.key}
                        value={input.type === 'toggle' ? inputValue(input, given) : given[input.key]}
                        placeholder={byDefault || undefined}
                        onChange={(value) => set(input.key, value)}
                    />
                );
            })}
            <p className="text-[11px] leading-snug text-muted-foreground">
                Con qué valores se ejecuta a esta hora. Vacío usa el valor por defecto.
            </p>
        </div>
    );
}

/** Pide los datos de entrada antes de ejecutar, con los que se usaron la última vez. */
export function RunDialog() {
    const asking = useEditorLayout().asking;
    const { arrange } = useEditor();
    return (
        <Dialog open={!!asking} onOpenChange={(open) => !open && arrange({ asking: undefined })}>
            <DialogContent>{asking && <RunForm from={asking.from} />}</DialogContent>
        </Dialog>
    );
}

function RunForm({ from }: { from?: string }) {
    const { arrange, run } = useEditor();
    const flow = useFlowStoreApi();
    const inputs = useFlowStore((s) => s.inputs);
    const [values, setValues] = useState(() => {
        const given = flow.getState().givenFor(from);
        return Object.fromEntries(inputs.map((input) => [input.key, inputValue(input, given)]));
    });
    const ready = inputs.every((input) => !inputProblem(input, values[input.key]));

    return (
        <form
            className="contents"
            onSubmit={(e) => {
                e.preventDefault();
                if (ready) run(from, values);
            }}
        >
            <DialogHeader>
                <DialogTitle>Ejecutar el flujo</DialogTitle>
                <DialogDescription>Con qué datos empieza esta vez.</DialogDescription>
            </DialogHeader>
            <div className="-mx-1 flex max-h-[50vh] flex-col gap-2 overflow-x-hidden overflow-y-auto px-1 py-0.5">
                {inputs.map((input) => (
                    <ValueField
                        key={input.key}
                        input={input}
                        label={input.key}
                        value={values[input.key]}
                        onChange={(value) => setValues({ ...values, [input.key]: value })}
                    />
                ))}
            </div>
            <DialogFooter>
                <Button type="button" variant="outline" onClick={() => arrange({ asking: undefined })}>
                    Cancelar
                </Button>
                <Button type="submit" disabled={!ready}>
                    Ejecutar
                </Button>
            </DialogFooter>
        </form>
    );
}
