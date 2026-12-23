import { expect, it } from 'vitest';
import type { BetaModelInfo } from '@anthropic-ai/sdk/resources/beta/models';
import { modelOptions } from './anthropic';

const yes = { supported: true };
const no = { supported: false };
const model = (id: string, line: string, more = {}) =>
    ({
        id,
        line,
        display_name: id,
        lifecycle: 'active',
        max_input_tokens: 1_000_000,
        max_tokens: 128_000,
        allowed_fallback_models: [],
        capabilities: {
            thinking: { types: { adaptive: yes } },
            effort: { low: yes, medium: yes, high: yes, xhigh: null, max: yes },
        },
        ...more,
    }) as unknown as BetaModelInfo;

it('destaca el más nuevo de cada familia y deja fuera los que no piensan como hace falta', () => {
    const options = modelOptions([
        model('opus-nuevo', 'opus', { allowed_fallback_models: ['opus-viejo'] }),
        model('haiku-retirandose', 'haiku', { lifecycle: 'deprecated' }),
        model('opus-viejo', 'opus'),
        model('haiku', 'haiku'),
        model('antiguo', 'haiku', { capabilities: { thinking: { types: { adaptive: no } } } }),
    ]);
    expect(options.map((m) => [m.id, m.recommended])).toEqual([
        ['opus-nuevo', true],
        ['haiku-retirandose', false],
        ['opus-viejo', false],
        ['haiku', true],
    ]);
    expect(options[0]).toMatchObject({ fallback: true, efforts: ['low', 'medium', 'high', 'max'] });
    expect(options[2].fallback).toBe(false);
});
