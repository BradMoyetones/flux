import { useEffect, useState } from 'react';
import { api, LOG_EVENT, type LogLine } from '@flux/api';
import { clock } from '@/shared/utils/time';

/** Las mismas que guarda Rust. */
const LIMIT = 1000;

const TONE: Partial<Record<LogLine['level'], string>> = { ERROR: 'text-destructive', WARN: 'text-warning' };

/** Lo que va contando el motor, de todos los flujos. */
export function Console() {
    const [lines, setLines] = useState<LogLine[]>([]);

    useEffect(() => {
        let open = true;
        const listening = api.events.listen<LogLine[]>(LOG_EVENT, ({ payload }) =>
            setLines((previous) => [...previous, ...payload].slice(-LIMIT))
        );
        listening
            .then(() => api.window.getTerminalHistory())
            .then((history) => open && setLines(history))
            .catch(console.error);
        return () => {
            open = false;
            listening.then((stop) => stop());
        };
    }, []);

    return (
        // Al revés, el navegador mantiene a la vista la última línea mientras no se suba.
        <div
            className="flex h-full cursor-text flex-col-reverse overflow-y-auto p-2 font-mono text-xs leading-5 select-text"
            tabIndex={0}
        >
            <div className="mb-auto">
                {lines.map(({ at, level, message }, i) => (
                    <p key={i} className="wrap-anywhere whitespace-pre-wrap">
                        <span className={TONE[level] ?? 'text-muted-foreground'}>
                            {clock(at)} {level.padEnd(5)}{' '}
                        </span>
                        <span className={TONE[level]}>{message}</span>
                    </p>
                ))}
            </div>
        </div>
    );
}
