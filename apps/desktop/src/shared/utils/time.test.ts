import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ago, duration, soon } from './time';

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 17, 15, 22));
});
afterEach(() => vi.useRealTimers());

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

it('dice hace cuánto y cuándo será', () => {
    expect([at(17, 15, 22), at(17, 15, 14), at(17, 9, 22), at(15, 15, 22)].map(ago)).toEqual([
        'ahora',
        'hace 8 min',
        'hace 6 h',
        'hace 2 d',
    ]);
    expect([at(17, 15, 30), at(18, 8)].map(soon)).toEqual(['15:30', 'mañana 08:00']);
    expect(soon(at(21, 8))).toMatch(/^lun.*21.*08:00$/);
    expect([412, 1900].map(duration)).toEqual(['412 ms', '1,9 s']);
});
