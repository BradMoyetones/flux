import { describe, expect, it } from 'vitest';
import { DEFAULTS, describeSchedule, parseCron, type Schedule, toCron } from './schedule';

describe('schedule', () => {
    it('reads the cron it writes', () => {
        for (const schedule of [
            ...Object.values(DEFAULTS),
            { every: 'minutes', n: 1 },
            { every: 'hours', n: 3, minute: 30 },
            { every: 'weeks', days: [1, 4], hour: 8, minute: 30 },
            { every: 'months', day: 15, hour: 23, minute: 59 },
        ] satisfies Schedule[]) {
            expect(parseCron(toCron(schedule))).toEqual(schedule);
        }
    });

    it('understands the usual expressions', () => {
        expect(parseCron('0 * * * *')).toEqual({ every: 'hours', n: 1, minute: 0 });
        expect(parseCron('*/5 * * * *')).toEqual({ every: 'minutes', n: 5 });
        expect(parseCron('30 8 * * 7')).toEqual({ every: 'weeks', days: [0], hour: 8, minute: 30 });
    });

    it('leaves the rest as a custom cron', () => {
        expect(parseCron('0 9-17 * * 1-5')).toBeNull();
        expect(parseCron('0 8 1 1 *')).toBeNull();
        expect(parseCron('0 0 8 * * *')).toBeNull();
        expect(parseCron('60 8 * * *')).toBeNull();
        expect(parseCron('nada')).toBeNull();
    });

    it('says it in Spanish', () => {
        expect(describeSchedule({ every: 'minutes', n: 15 })).toBe('Cada 15 minutos');
        expect(describeSchedule({ every: 'hours', n: 1, minute: 0 })).toBe('Cada hora, en el minuto 0');
        expect(describeSchedule({ every: 'weeks', days: [4, 1], hour: 8, minute: 30 })).toBe(
            'Los lunes y jueves a las 08:30'
        );
        expect(describeSchedule({ every: 'weeks', days: [6, 0], hour: 9, minute: 0 })).toBe(
            'Los sábados y domingos a las 09:00'
        );
        expect(describeSchedule({ every: 'months', day: 5, hour: 7, minute: 5 })).toBe(
            'El día 5 de cada mes a las 07:05'
        );
    });
});
