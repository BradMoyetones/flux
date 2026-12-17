import { Fragment, useId } from 'react';
import type { KeyValueRow, NodeField } from '@flux/api';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { Separator } from '@flux/ui/separator';
import { Switch } from '@flux/ui/switch';
import { Textarea } from '@flux/ui/textarea';
import { KeyValueBuilder } from '../ui/components/key-value-builder';
import { activeFields, fieldChoices, fieldValue } from './specs';
import { SecretField } from './secret-field';
import { WhatsAppAccountField, WhatsAppContactField, WhatsAppGroupField } from './whatsapp-fields';

type Config = Record<string, unknown>;

export interface CustomFieldProps {
    id: string;
    value: string;
    config: Config;
    /** Cambia uno o varios campos a la vez. */
    onChange: (patch: Config) => void;
}

/** Campos que no se pueden dibujar solo con su descripción. */
const CUSTOM_FIELDS: Record<string, React.ComponentType<CustomFieldProps>> = {
    'whatsapp-account': WhatsAppAccountField,
    'whatsapp-group': WhatsAppGroupField,
    'whatsapp-contact': WhatsAppContactField,
};

/** Un formulario a partir de la descripción de sus campos. */
export function ConfigForm({ fields, config, onChange }: {
    fields: NodeField[];
    config: Config;
    onChange: (config: Config) => void;
}) {
    return (
        <div className="flex flex-col gap-3">
            {activeFields(fields, config).map((field) => field.kind !== 'hidden' && (
                // Dos campos con la misma clave y distinto tipo son controles distintos.
                <Fragment key={`${field.key}:${field.kind}`}>
                    {field.section && (
                        <>
                            <Separator />
                            <h4 className="text-xs font-semibold">{field.section}</h4>
                        </>
                    )}
                    <FieldRow
                        field={field}
                        value={fieldValue(fields, field.key, config)}
                        config={config}
                        onChange={(patch) => onChange({ ...config, ...patch })}
                    />
                </Fragment>
            ))}
        </div>
    );
}

interface FieldProps {
    field: NodeField;
    value: unknown;
    config: Config;
    onChange: (patch: Config) => void;
}

function FieldRow(props: FieldProps) {
    const { field } = props;
    const id = useId();
    const help = field.help && <p className="text-[11px] text-muted-foreground">{field.help}</p>;

    if (field.kind === 'toggle') {
        return (
            <div className="space-y-1">
                <div className="flex items-center justify-between">
                    <Label htmlFor={id} className="text-xs">{field.label}</Label>
                    <Switch
                        id={id}
                        checked={props.value === true}
                        onCheckedChange={(checked) => props.onChange({ [field.key]: checked })}
                    />
                </div>
                {help}
            </div>
        );
    }
    return (
        <div className="space-y-1.5">
            <Label htmlFor={id} className="text-xs font-medium text-muted-foreground">{field.label}</Label>
            <FieldControl {...props} id={id} />
            {help}
        </div>
    );
}

function FieldControl({ id, field, value, config, onChange }: FieldProps & { id: string }) {
    const text = String(value ?? '');
    const placeholder = field.placeholder ?? undefined;
    const set = (next: unknown) => onChange({ [field.key]: next });

    switch (field.kind) {
        case 'select':
            return (
                <Select value={text} onValueChange={set}>
                    <SelectTrigger id={id} className="w-full text-xs">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {fieldChoices(field, text).map((choice) => (
                            <SelectItem key={choice.value} value={choice.value} className="text-xs">{choice.label}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            );
        case 'keyValue':
            return (
                <KeyValueBuilder
                    label={field.label}
                    rows={Array.isArray(value) ? (value as KeyValueRow[]) : []}
                    files={field.files}
                    onChange={set}
                />
            );
        case 'secret':
            return <SecretField id={id} value={text} onChange={set} />;
        case 'number':
            return (
                <Input
                    id={id}
                    type="number"
                    min={field.min}
                    value={text}
                    // Vacío vale: al ejecutar se usa el valor por defecto.
                    onChange={(e) => set(e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder={String(field.default)}
                    className="text-xs"
                />
            );
        case 'custom': {
            const Custom = CUSTOM_FIELDS[field.component];
            if (Custom) return <Custom id={id} value={text} config={config} onChange={onChange} />;
            break;
        }
        case 'json':
            return (
                <Textarea id={id} value={text} onChange={(e) => set(e.target.value)} placeholder={placeholder} className="min-h-20 font-mono text-xs" />
            );
        case 'text':
            if (field.multiline) {
                return (
                    <Textarea id={id} value={text} onChange={(e) => set(e.target.value)} placeholder={placeholder} className="min-h-20 text-xs" />
                );
            }
    }
    return <Input id={id} value={text} onChange={(e) => set(e.target.value)} placeholder={placeholder} className="text-xs" />;
}
