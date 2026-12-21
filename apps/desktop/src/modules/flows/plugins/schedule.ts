/**
 * El horario como lo piensa una persona («los lunes a las 8:30») y su expresión cron de 5 campos,
 * la que entiende `croner` en el planificador. Lo que no encaja en un intervalo queda como cron a mano.
 */
export type Schedule =
    | { every: 'minutes'; n: number }
    | { every: 'hours'; n: number; minute: number }
    | { every: 'days'; hour: number; minute: number }
    | { every: 'weeks'; days: number[]; hour: number; minute: number }
    | { every: 'months'; day: number; hour: number; minute: number };

export type Every = Schedule['every'];

/** Lunes primero, como en el calendario de aquí. En cron, el domingo es 0. */
export const WEEKDAYS = [
    { value: 1, short: 'L', name: 'lunes' },
    { value: 2, short: 'M', name: 'martes' },
    { value: 3, short: 'X', name: 'miércoles' },
    { value: 4, short: 'J', name: 'jueves' },
    { value: 5, short: 'V', name: 'viernes' },
    { value: 6, short: 'S', name: 'sábado' },
    { value: 0, short: 'D', name: 'domingo' },
];

/** Lo que se pone al elegir un intervalo. */
export const DEFAULTS: Record<Every, Schedule> = {
    minutes: { every: 'minutes', n: 15 },
    hours: { every: 'hours', n: 1, minute: 0 },
    days: { every: 'days', hour: 8, minute: 0 },
    weeks: { every: 'weeks', days: [1], hour: 8, minute: 0 },
    months: { every: 'months', day: 1, hour: 8, minute: 0 },
};

const inRange = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

export function toCron(s: Schedule): string {
    switch (s.every) {
        case 'minutes':
            return s.n === 1 ? '* * * * *' : `*/${s.n} * * * *`;
        case 'hours':
            return `${s.minute} ${s.n === 1 ? '*' : `*/${s.n}`} * * *`;
        case 'days':
            return `${s.minute} ${s.hour} * * *`;
        case 'weeks':
            return `${s.minute} ${s.hour} * * ${[...s.days].sort((a, b) => a - b).join(',')}`;
        case 'months':
            return `${s.minute} ${s.hour} ${s.day} * *`;
    }
}

/** El intervalo que escribe esa expresión, o `null` si es otra cosa (se edita como cron). */
export function parseCron(expression: string): Schedule | null {
    const parts = expression.trim().split(/\s+/);
    if (parts.length !== 5) return null;
    const [min, hour, dom, month, dow] = parts;
    if (month !== '*') return null;
    const step = (text: string) => (text === '*' ? 1 : /^\*\/\d+$/.test(text) ? Number(text.slice(2)) : NaN);
    const num = (text: string) => (/^\d+$/.test(text) ? Number(text) : NaN);

    if (hour === '*' && dom === '*' && dow === '*' && min.startsWith('*')) {
        const n = step(min);
        return inRange(n, 1, 59) ? { every: 'minutes', n } : null;
    }
    const minute = num(min);
    if (!inRange(minute, 0, 59) || hour.includes(',')) return null;
    if (hour.startsWith('*') && dom === '*' && dow === '*') {
        const n = step(hour);
        return inRange(n, 1, 23) ? { every: 'hours', n, minute } : null;
    }
    const h = num(hour);
    if (!inRange(h, 0, 23)) return null;
    if (dom === '*' && dow === '*') return { every: 'days', hour: h, minute };
    if (dom === '*' && /^[\d,]+$/.test(dow)) {
        // 7 también es domingo.
        const days = [...new Set(dow.split(',').map((d) => Number(d) % 7))];
        return days.every((d) => inRange(d, 0, 6)) ? { every: 'weeks', days, hour: h, minute } : null;
    }
    const day = num(dom);
    if (dow === '*' && inRange(day, 1, 31)) return { every: 'months', day, hour: h, minute };
    return null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const time = (hour: number, minute: number) => `${pad(hour)}:${pad(minute)}`;

function list(words: string[]): string {
    return words.length > 1 ? `${words.slice(0, -1).join(', ')} y ${words.at(-1)}` : words[0];
}

/** En una frase: «Los lunes y jueves a las 08:30». */
export function describeSchedule(s: Schedule): string {
    switch (s.every) {
        case 'minutes':
            return s.n === 1 ? 'Cada minuto' : `Cada ${s.n} minutos`;
        case 'hours':
            return `${s.n === 1 ? 'Cada hora' : `Cada ${s.n} horas`}, en el minuto ${s.minute}`;
        case 'days':
            return `Todos los días a las ${time(s.hour, s.minute)}`;
        case 'weeks': {
            const names = WEEKDAYS.filter((d) => s.days.includes(d.value)).map((d) => d.name);
            if (names.length === 7) return `Todos los días a las ${time(s.hour, s.minute)}`;
            return `Los ${list(names.map((n) => (n.endsWith('s') ? n : `${n}s`)))} a las ${time(s.hour, s.minute)}`;
        }
        case 'months':
            return `El día ${s.day} de cada mes a las ${time(s.hour, s.minute)}`;
    }
}
