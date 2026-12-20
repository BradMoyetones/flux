import { useEffect, useState } from 'react';
import { api } from '@flux/api';
import { Input } from '@flux/ui/input';
import { TimezoneSelect } from '@/components/timezone-select';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';
import { soon } from '@/shared/utils/time';
import type { CustomFieldProps } from './config-form';

/** La expresión cron y, debajo, cuándo saltaría con todo lo que hay escrito en el nodo. */
export function CronField({ id, value, config, onChange }: CustomFieldProps) {
    return (
        <>
            <Input
                id={id}
                value={value}
                onChange={(e) => onChange({ expression: e.target.value })}
                className="font-mono"
            />
            <NextRun config={config} />
        </>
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
