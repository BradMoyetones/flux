import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { CaseRow, KeyValueRow, NodeField, ShapeRow } from '@flux/api';
import { cn } from 'cn';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { Switch } from '@flux/ui/switch';
import { AccountField } from '@/modules/connections/account-field';
import { CONNECTORS } from '@/modules/connections/connectors';
import { CasesField } from '../ui/components/cases-field';
import { KeyValueTable } from '../ui/components/key-value-table';
import { ShapeField } from '../ui/components/shape-field';
import { AiModelField } from './ai-model-field';
import { CodeField } from './code-field';
import { activeFields, fieldChoices, fieldValue } from './specs';
import { DateTimeField } from './date-time-field';
import { ExpressionField, ExpressionInput } from './expression/expression-field';
import { FolderField } from './folder-field';
import { CronField, TimezoneField } from './schedule-fields';
import { ScriptParamsField } from './script-params';
import { PermissionField } from './script-permission';
import { SecretField } from './secret-field';
import { WorkflowField, WorkflowInputsField } from './subflow-fields';
import { WebhookField } from './webhook-field';
import { WhatsAppContactField, WhatsAppGroupField } from './whatsapp-fields';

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
    'ai-model': AiModelField,
    cron: CronField,
    folder: FolderField,
    timezone: TimezoneField,
    workflow: WorkflowField,
    'whatsapp-group': WhatsAppGroupField,
    'whatsapp-contact': WhatsAppContactField,
    'webhook-url': WebhookField,
    'script-params': ScriptParamsField,
    'script-permission': (props) => <PermissionField nodeType="script" {...props} />,
    'program-permission': (props) => <PermissionField nodeType="program" {...props} />,
};

/** Un formulario a partir de la descripción de sus campos. Cada `section` se pliega. */
export function ConfigForm({
    fields,
    config,
    problems = {},
    onChange,
}: {
    fields: NodeField[];
    config: Config;
    /** Qué le pasa a cada campo que hay que marcar, por su clave. */
    problems?: Record<string, string>;
    onChange: (config: Config) => void;
}) {
    const groups: { title: string | null; fields: NodeField[] }[] = [];
    for (const field of activeFields(fields, config)) {
        if (field.kind === 'hidden') continue;
        if (!groups.length || field.section) groups.push({ title: field.section, fields: [] });
        groups[groups.length - 1].fields.push(field);
    }
    const changed = (field: NodeField) =>
        JSON.stringify(fieldValue(fields, field.key, config)) !== JSON.stringify(field.default);

    return groups.map(({ title, fields: group }, i) => {
        const rows = group.map((field) => (
            // Dos campos con la misma clave y distinto tipo son controles distintos.
            <FieldRow
                key={`${field.key}:${field.kind}`}
                field={field}
                value={fieldValue(fields, field.key, config)}
                config={config}
                problem={problems[field.key]}
                onChange={(patch) => onChange({ ...config, ...patch })}
            />
        ));
        return title ? (
            <Section key={title} title={title} changed={group.some(changed)}>
                {rows}
            </Section>
        ) : (
            <div key={i} className="flex flex-col gap-3 p-3">
                {rows}
            </div>
        );
    });
}

/** Se abre sola si al mostrarse ya tiene algo distinto de lo normal. */
function Section({ title, changed, children }: { title: string; changed: boolean; children: ReactNode }) {
    const [open, setOpen] = useState(changed);
    return (
        <details className="group/section border-t" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
            <summary className="flex h-8 cursor-default list-none items-center gap-1.5 px-3 font-medium outline-none select-none hover:bg-muted/50 focus-visible:bg-muted [&::-webkit-details-marker]:hidden">
                <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-open/section:rotate-90" />
                {title}
                {changed && (
                    <span
                        className="size-1.5 rounded-full bg-primary"
                        role="img"
                        aria-label="Con cambios"
                        title="Distinto de lo normal"
                    />
                )}
            </summary>
            <div className="flex flex-col gap-3 px-3 pt-1 pb-3">{children}</div>
        </details>
    );
}

interface FieldProps {
    field: NodeField;
    value: unknown;
    config: Config;
    /** Por qué no vale lo que tiene. */
    problem?: string;
    /** `stacked`: el control, debajo de su nombre. `inline`: al lado, como una opción de una lista. */
    layout?: 'stacked' | 'inline';
    /** Si se da, un botón para volver al valor inicial. */
    onReset?: () => void;
    resetLabel?: string;
    onChange: (patch: Config) => void;
}

export const REQUIRED = 'Rellena este campo para probar el nodo.';

/** Un ejemplo se lee como tal, para que el campo no parezca ya relleno. */
const hintOf = (field: NodeField) =>
    field.placeholder ? (field.example ? `p. ej. ${field.placeholder}` : field.placeholder) : undefined;

/** Los controles cortos van en la misma línea que su nombre. */
const SHORT = ['toggle', 'select', 'number', 'dateTime'];

export function FieldRow(props: FieldProps) {
    const { field, value, config, problem, layout, onReset, resetLabel = 'Restablecer', onChange } = props;
    const invalid = problem !== undefined;
    const id = useId();
    const help = (
        <>
            {invalid && <p className="text-[11px] leading-snug text-destructive">{problem}</p>}
            {field.help && <p className="text-[11px] leading-snug text-muted-foreground">{field.help}</p>}
        </>
    );

    if (field.kind === 'keyValue') {
        return (
            <KeyValueTable
                label={field.label}
                rows={Array.isArray(value) ? (value as KeyValueRow[]) : []}
                files={field.files}
                onChange={(rows) => onChange({ [field.key]: rows })}
                help={help}
            />
        );
    }
    if (field.kind === 'workflowInputs') {
        return (
            <WorkflowInputsField
                label={field.label}
                workflowId={config[field.workflow]}
                rows={value}
                onChange={(rows) => onChange({ [field.key]: rows })}
            />
        );
    }
    if (field.kind === 'cases') {
        return (
            <CasesField
                label={field.label}
                rows={Array.isArray(value) ? (value as CaseRow[]) : []}
                onChange={(rows) => onChange({ [field.key]: rows })}
                help={help}
            />
        );
    }
    if (field.kind === 'shape') {
        return (
            <ShapeField
                label={field.label}
                rows={Array.isArray(value) ? (value as ShapeRow[]) : []}
                onChange={(rows) => onChange({ [field.key]: rows })}
                help={help}
            />
        );
    }
    if (field.kind === 'code' && field.multiline) {
        return (
            <CodeField
                label={field.label}
                value={String(value ?? '')}
                lang={String(config.language ?? 'text')}
                placeholder={hintOf(field)}
                help={help}
                onChange={(code) => onChange({ [field.key]: code })}
            />
        );
    }
    // El texto y el JSON aceptan `{{ }}`: llevan su propio encabezado, con «Datos» y «Ampliar».
    if (field.kind === 'json' || (field.kind === 'text' && layout !== 'inline')) {
        return (
            <ExpressionField
                id={id}
                label={field.label}
                value={typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2)}
                multiline={field.kind === 'text' && field.multiline}
                lang={field.kind === 'json' ? 'json' : (field.lang ?? undefined)}
                placeholder={hintOf(field)}
                browse={field.browse}
                suggestions={field.suggestions}
                invalid={invalid}
                help={help}
                onChange={(text) => onChange({ [field.key]: text })}
            />
        );
    }
    const label = (
        <span className="flex flex-wrap items-center gap-x-1.5">
            <Label
                htmlFor={id}
                className={cn('text-[13px] font-normal', layout !== 'inline' && 'text-muted-foreground')}
            >
                {field.label}
            </Label>
            {onReset && (
                <button
                    type="button"
                    title="Volver al valor inicial"
                    onClick={onReset}
                    className="rounded-sm text-[11px] text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                    {resetLabel}
                </button>
            )}
        </span>
    );
    const beside = layout === 'inline' || (layout === 'stacked' ? field.kind === 'toggle' : SHORT.includes(field.kind));
    return (
        <div className="space-y-1" aria-invalid={invalid || undefined}>
            {beside ? (
                <div className="flex min-h-7 items-center justify-between gap-3">
                    {label}
                    <FieldControl {...props} id={id} />
                </div>
            ) : (
                <>
                    {label}
                    <FieldControl {...props} id={id} />
                </>
            )}
            {help}
        </div>
    );
}

function FieldControl({ id, field, value, config, layout, onChange }: FieldProps & { id: string }) {
    const text = String(value ?? '');
    const placeholder = hintOf(field);
    const set = (next: unknown) => onChange({ [field.key]: next });

    // El motor las acepta también aquí, y estos controles no saben mostrarlas: parecerían vacíos.
    if ((field.kind === 'number' || field.kind === 'dateTime') && text.includes('{{')) {
        return (
            <ExpressionInput
                id={id}
                value={text}
                onChange={(next) => set(next.includes('{{') ? next : field.default)}
                label={field.label}
                className="w-44 flex-none"
            />
        );
    }
    switch (field.kind) {
        case 'toggle':
            return <Switch id={id} size={layout ? 'sm' : undefined} checked={value === true} onCheckedChange={set} />;
        case 'select':
            return (
                <Select value={text} onValueChange={set}>
                    <SelectTrigger id={id} className={layout === 'stacked' ? 'w-full' : 'w-44'}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {fieldChoices(field, text).map((choice) => (
                            <SelectItem key={choice.value} value={choice.value}>
                                {choice.label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            );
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
                    className="w-24 text-right tabular-nums"
                />
            );
        case 'dateTime':
            return <DateTimeField id={id} empty={placeholder} value={text} onChange={set} />;
        case 'secret':
            return layout === 'inline' ? (
                <div className="w-44">
                    <SecretField id={id} value={text} placeholder={placeholder} onChange={set} />
                </div>
            ) : (
                <SecretField id={id} value={text} placeholder={placeholder} onChange={set} />
            );
        case 'text':
            return (
                <ExpressionInput
                    id={id}
                    value={text}
                    onChange={set}
                    placeholder={placeholder}
                    label={field.label}
                    className="w-44 flex-none"
                />
            );
        case 'custom': {
            const connector = CONNECTORS.find((c) => field.component === `${c.id}-account`);
            if (connector) return <AccountField connector={connector} id={id} value={text} onChange={set} />;
            const Custom = CUSTOM_FIELDS[field.component];
            if (Custom) return <Custom id={id} value={text} config={config} onChange={onChange} />;
            break;
        }
        case 'code':
            // Una orden de una línea; el código de varias lo dibuja `CodeField`.
            return (
                <Input
                    id={id}
                    value={text}
                    onChange={(e) => set(e.target.value)}
                    placeholder={placeholder}
                    spellCheck={false}
                    className="font-mono md:text-xs"
                />
            );
    }
    return <Input id={id} value={text} onChange={(e) => set(e.target.value)} placeholder={placeholder} />;
}
