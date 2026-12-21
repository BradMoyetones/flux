import { useEffect, useState } from 'react';
import { api } from '@flux/api';
import { Input } from '@flux/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { Toggle } from '@flux/ui/toggle';
import { TimezoneSelect } from '@/components/timezone-select';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { soon } from '@/shared/utils/time';
import type { CustomFieldProps } from './config-form';
import { DEFAULTS, describeSchedule, parseCron, toCron, WEEKDAYS, type Every, type Schedule } from './schedule';

const EVERY: { value: Every | 'custom'; label: string }[] = [
    { value: 'minutes', label: 'Minutos' },
    { value: 'hours', label: 'Horas' },
    { value: 'days', label: 'Días' },
    { value: 'weeks', label: 'Semanas' },
    { value: 'months', label: 'Meses' },
    { value: 'custom', label: 'Cron personalizado' },
];

/**
 * El horario por intervalos («Cada: semanas, los lunes a las 08:30»); se guarda como cron.
 * Lo que no encaja en un intervalo se edita como cron a mano. Debajo, cuándo saltaría.
 */
export function CronField({ id, value, config, onChange }: CustomFieldProps) {
    const parsed = parseCron(value);
    const [custom, setCustom] = useState(() => !parsed && value.trim() !== '');
    const schedule = custom ? null : (parsed ?? DEFAULTS.hours);
    const save = (next: Schedule) => onChange({ expression: toCron(next) });

    const choose = (every: string) => {
        setCustom(every === 'custom');
        if (every !== 'custom') save(DEFAULTS[every as Every]);
    };

    return (
        <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted-foreground">Cada</span>
                <Select value={schedule?.every ?? 'custom'} onValueChange={choose}>
                    <SelectTrigger id={id} className="w-44">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {EVERY.map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                                {option.label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                {schedule && <Interval schedule={schedule} onChange={save} />}
            </div>
            {schedule ? (
                <p className="text-xs">{describeSchedule(schedule)}</p>
            ) : (
                <Input
                    value={value}
                    onChange={(e) => onChange({ expression: e.target.value })}
                    placeholder="p. ej. 0 9-17 * * 1-5"
                    aria-label="Expresión cron"
                    className="font-mono"
                />
            )}
            <NextRun config={config} />
        </>
    );
}

/** Solo los campos que necesita cada intervalo. */
function Interval({ schedule: s, onChange }: { schedule: Schedule; onChange: (s: Schedule) => void }) {
    const at = 'hour' in s && (
        <>
            <span className="text-muted-foreground">a las</span>
            <TimeInput hour={s.hour} minute={s.minute} onChange={(hour, minute) => onChange({ ...s, hour, minute })} />
        </>
    );
    switch (s.every) {
        case 'minutes':
            return <NumberInput label="Minutos" value={s.n} min={1} max={59} onChange={(n) => onChange({ ...s, n })} />;
        case 'hours':
            return (
                <>
                    <NumberInput label="Horas" value={s.n} min={1} max={23} onChange={(n) => onChange({ ...s, n })} />
                    <span className="text-muted-foreground">en el minuto</span>
                    <NumberInput
                        label="Minuto"
                        value={s.minute}
                        min={0}
                        max={59}
                        onChange={(minute) => onChange({ ...s, minute })}
                    />
                </>
            );
        case 'days':
            return at;
        case 'weeks':
            return (
                <>
                    <div className="flex gap-1" role="group" aria-label="Días de la semana">
                        {WEEKDAYS.map((day) => (
                            <Toggle
                                key={day.value}
                                variant="outline"
                                size="sm"
                                className="w-7 data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
                                pressed={s.days.includes(day.value)}
                                aria-label={day.name}
                                title={day.name}
                                onPressedChange={(on) => {
                                    const days = on ? [...s.days, day.value] : s.days.filter((d) => d !== day.value);
                                    if (days.length) onChange({ ...s, days });
                                }}
                            >
                                {day.short}
                            </Toggle>
                        ))}
                    </div>
                    {at}
                </>
            );
        case 'months':
            return (
                <>
                    <span className="text-muted-foreground">el día</span>
                    <NumberInput
                        label="Día"
                        value={s.day}
                        min={1}
                        max={31}
                        onChange={(day) => onChange({ ...s, day })}
                    />
                    {at}
                </>
            );
    }
}

interface NumberInputProps {
    label: string;
    value: number;
    min: number;
    max: number;
    onChange: (n: number) => void;
}

/** Ignora lo que está fuera del rango mientras se escribe, así el cron nunca queda roto. */
function NumberInput({ label, value, min, max, onChange }: NumberInputProps) {
    return (
        <Input
            type="number"
            inputMode="numeric"
            aria-label={label}
            min={min}
            max={max}
            value={value}
            onChange={(e) => {
                const n = e.target.valueAsNumber;
                if (Number.isInteger(n) && n >= min && n <= max) onChange(n);
            }}
            className="w-16 tabular-nums"
        />
    );
}

function TimeInput({
    hour,
    minute,
    onChange,
}: {
    hour: number;
    minute: number;
    onChange: (h: number, m: number) => void;
}) {
    const pad = (n: number) => String(n).padStart(2, '0');
    return (
        <Input
            type="time"
            aria-label="Hora"
            value={`${pad(hour)}:${pad(minute)}`}
            onChange={(e) => {
                const [h, m] = e.target.value.split(':').map(Number);
                if (Number.isInteger(h) && Number.isInteger(m)) onChange(h, m);
            }}
            className="w-34 tabular-nums"
        />
    );
}

function NextRun({ config }: Pick<CustomFieldProps, 'config'>) {
    const [result, setResult] = useState<{ text: string; error?: boolean } | null>(null);
    useEffect(() => {
        let current = true;
        const show = (next: typeof result) => current && setResult(next);
        api.scheduler.nextRun(config).then(
            (next) =>
                show({ text: next ? `Próxima ejecución: ${soon(next)}` : 'Con estas fechas no se ejecutará nunca.' }),
            (error) => show({ text: errorMessage(error), error: true })
        );
        return () => {
            current = false;
        };
    }, [config]);
    return (
        result && (
            <p className={`text-[11px] leading-snug ${result.error ? 'text-destructive' : 'text-muted-foreground'}`}>
                {result.text}
            </p>
        )
    );
}

/** Sin elegir, la de los ajustes de Flux. */
export function TimezoneField({ value, onChange }: CustomFieldProps) {
    const fallback = useUserStore((s) => s.timezone);
    return <TimezoneSelect value={value || fallback} onChange={(timezone) => onChange({ timezone })} />;
}
