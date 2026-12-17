import { useEffect, useState, type ReactNode } from 'react';
import { Plus, Settings2, X } from 'lucide-react';
import { api, type Trigger } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Label } from '@flux/ui/label';
import { Switch } from '@flux/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { Textarea } from '@flux/ui/textarea';
import { TimezoneSelect } from '@/components/timezone-select';
import { useTabId } from '@/shared/state/tab-context';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { soon } from '@/shared/utils/time';
import { useFlowDirty, useFlowStore } from '../../core/use-flow-store';
import { PanelHeader, PanelScroll } from './panel';

type Cron = Extract<Trigger, { type: 'cron' }>;

/** La descripción del flujo y cuándo se ejecuta. */
export function FlowPanel() {
    const description = useFlowStore((s) => s.description);
    const setDescription = useFlowStore((s) => s.setDescription);
    const trigger = useFlowStore((s) => s.trigger);
    const savedTrigger = useFlowStore((s) => s.savedTrigger);
    const setTrigger = useFlowStore((s) => s.setTrigger);

    const changeType = (type: string) => {
        if (type === 'manual') return setTrigger({ type });
        // Volver a «Programado» sin haber guardado recupera lo que había.
        setTrigger(savedTrigger.type === 'cron' ? savedTrigger : { type: 'cron', expression: '0 * * * *' });
    };

    return (
        <div className="flex h-full flex-col bg-background">
            <PanelHeader>
                <Settings2 className="size-4 text-muted-foreground" />
                <h2 className="flex-1 font-medium">Ajustes del flujo</h2>
            </PanelHeader>
            <PanelScroll>
                <div className="flex flex-col gap-3 p-3">
                    <Field label="Descripción">
                        <Textarea
                            aria-label="Descripción"
                            value={description ?? ''}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder="Qué hace este flujo"
                            className="min-h-16"
                        />
                    </Field>
                    <Field label="Se ejecuta">
                        <Tabs value={trigger.type} onValueChange={changeType}>
                            <TabsList className="w-full">
                                <TabsTrigger value="manual">Manual</TabsTrigger>
                                <TabsTrigger value="cron">Programado</TabsTrigger>
                            </TabsList>
                        </Tabs>
                    </Field>
                    {trigger.type === 'cron' && <CronFields trigger={trigger} />}
                </div>
            </PanelScroll>
        </div>
    );
}

function CronFields({ trigger }: { trigger: Cron }) {
    const setTrigger = useFlowStore((s) => s.setTrigger);
    const defaultTimezone = useUserStore((s) => s.timezone);
    const change = (patch: Partial<Cron>) => setTrigger({ ...trigger, ...patch });

    return (
        <>
            <ActiveRow />
            <Field label="Expresión cron" help={<NextRun trigger={trigger} />}>
                <Input
                    aria-label="Expresión cron"
                    value={trigger.expression}
                    onChange={(e) => change({ expression: e.target.value })}
                    className="font-mono"
                />
            </Field>
            <Field label="Zona horaria">
                <TimezoneSelect
                    value={trigger.timezone || defaultTimezone}
                    onChange={(timezone) => change({ timezone })}
                />
            </Field>
            <DateRow
                label="Empieza"
                empty="Desde ahora"
                value={trigger.starts_at}
                onChange={(starts_at) => change({ starts_at })}
            />
            <DateRow
                label="Termina"
                empty="Nunca"
                value={trigger.expires_at}
                onChange={(expires_at) => change({ expires_at })}
            />
            <Field label="Máximo de ejecuciones">
                <Input
                    type="number"
                    min={1}
                    placeholder="Sin límite"
                    aria-label="Máximo de ejecuciones"
                    value={trigger.max_runs ?? ''}
                    onChange={(e) => change({ max_runs: Number(e.target.value) || undefined })}
                    className="w-28"
                />
            </Field>
        </>
    );
}

/** Pausar un flujo programado sin perder su horario. */
function ActiveRow() {
    const dirty = useFlowDirty(useTabId());
    const saved = useFlowStore((s) => s.savedTrigger.type === 'cron');
    const active = useFlowStore((s) => s.schedule !== null);
    const setActive = useFlowStore((s) => s.setActive);
    return (
        <div className="flex min-h-7 items-center justify-between gap-2">
            <span className="text-muted-foreground">Activo</span>
            {saved ? (
                <Switch
                    aria-label="Activo"
                    checked={active}
                    disabled={dirty}
                    title={dirty ? 'Guarda los cambios primero' : undefined}
                    onCheckedChange={setActive}
                />
            ) : (
                <span>Se activa al guardar</span>
            )}
        </div>
    );
}

/** Cuándo se ejecutaría con lo que hay escrito. */
function NextRun({ trigger }: { trigger: Cron }) {
    const [result, setResult] = useState<{ text: string; error?: boolean } | null>(null);
    useEffect(() => {
        let current = true;
        const show = (next: typeof result) => current && setResult(next);
        api.scheduler.nextRun(trigger).then(
            (next) =>
                show({ text: next ? `Próxima ejecución: ${soon(next)}` : 'Con estas fechas no se ejecutará nunca.' }),
            (error) => show({ text: errorMessage(error), error: true })
        );
        return () => {
            current = false;
        };
    }, [trigger]);
    return result && <span className={result.error ? 'text-destructive' : undefined}>{result.text}</span>;
}

function Field({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
    return (
        <div className="space-y-1">
            <Label className="text-[13px] font-normal text-muted-foreground">{label}</Label>
            {children}
            {help && <p className="text-[11px] leading-4 text-muted-foreground">{help}</p>}
        </div>
    );
}

/** El momento de ahora, como lo escribe un campo de fecha y hora. */
function now() {
    const date = new Date();
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** WebKit dibuja la fecha de hoy en un campo vacío, así que el campo solo aparece al poner una. */
function DateRow({
    label,
    empty,
    value,
    onChange,
}: {
    label: string;
    empty: string;
    value?: string;
    onChange: (value?: string) => void;
}) {
    return (
        <div className="flex min-h-7 items-center justify-between gap-2">
            <span className="text-muted-foreground">{label}</span>
            {value ? (
                <span className="flex items-center gap-1">
                    <Input
                        type="datetime-local"
                        aria-label={label}
                        value={value}
                        onChange={(e) => onChange(e.target.value || undefined)}
                    />
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Quitar la fecha: ${label}`}
                        onClick={() => onChange(undefined)}
                    >
                        <X />
                    </Button>
                </span>
            ) : (
                <span className="flex items-center gap-1">
                    {empty}
                    <Button variant="ghost" size="xs" className="-mr-2" onClick={() => onChange(now())}>
                        <Plus />
                        Poner fecha
                    </Button>
                </span>
            )}
        </div>
    );
}
