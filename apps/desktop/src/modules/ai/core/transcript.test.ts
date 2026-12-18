import { describe, expect, it } from 'vitest';
import type { AgentEvent } from './agent';
import { applyEvent, endTurn, showsProgress, userItem, type ChatItem } from './transcript';

const play = (events: AgentEvent[], start: ChatItem[] = [userItem('hola', [])]) =>
    events.reduce((items, event, i) => applyEvent(items, event, i * 1000), start);

const shape = (items: ChatItem[]) =>
    items.map((item) => {
        if (item.kind === 'tool') return ['tool', item.title, item.state];
        if (item.kind === 'thinking') return ['thinking', item.text, item.ms];
        if (item.kind === 'text' || item.kind === 'user' || item.kind === 'notice') return [item.kind, item.text];
        return [item.kind];
    });

describe('transcript', () => {
    it('junta el texto, cierra el razonamiento con lo que tardó y sigue cada llamada', () => {
        const items = play([
            { type: 'thinking', delta: 'Miro ' },
            { type: 'thinking', delta: 'el flujo' },
            { type: 'text', delta: 'Voy ' },
            { type: 'text', delta: 'a añadirlo' },
            { type: 'tool-start', id: 't1', name: 'add_node' },
            { type: 'tool-call', id: 't1', name: 'add_node', title: 'Añadir HTTP', input: { type: 'http' } },
            { type: 'tool-done', id: 't1', ok: true, content: '{}' },
            { type: 'stopped', reason: 'cut' },
        ]);
        expect(shape(items)).toEqual([
            ['user', 'hola'],
            ['thinking', 'Miro el flujo', 2000],
            ['text', 'Voy a añadirlo'],
            ['tool', 'Añadir HTTP', 'done'],
            ['notice', expect.stringContaining('se cortó')],
        ]);
    });

    it('al pedir de nuevo la respuesta quita solo lo que llegó de ella', () => {
        const items = play([
            { type: 'tool-call', id: 't1', name: 'get_flow', title: 'Leer el flujo', input: {} },
            { type: 'tool-done', id: 't1', ok: true, content: '{}' },
            { type: 'text', delta: 'Ahora ' },
            { type: 'tool-start', id: 't2', name: 'connect' },
            { type: 'restart' },
        ]);
        expect(shape(items)).toEqual([['user', 'hola'], ['tool', 'Leer el flujo', 'done']]);
    });

    it('al cortar, lo que no terminó queda como fallido y lo que no se escribió desaparece', () => {
        const items = play([
            { type: 'tool-call', id: 't1', name: 'run_node', title: 'Probar pedir', input: {} },
            { type: 'tool-start', id: 't2', name: 'connect' },
        ]);
        expect(shape(endTurn(items))).toEqual([['user', 'hola'], ['tool', 'Probar pedir', 'error']]);
    });

    it('sabe cuándo no se ve nada moverse mientras trabaja', () => {
        const waiting = play([
            { type: 'tool-call', id: 't1', name: 'get_flow', title: 'Leer el flujo', input: {} },
            { type: 'tool-done', id: 't1', ok: true, content: '{}' },
        ]);
        expect(showsProgress(waiting)).toBe(false);
        expect(showsProgress(play([{ type: 'thinking', delta: 'Miro' }]))).toBe(true);
        expect(showsProgress(play([{ type: 'tool-start', id: 't2', name: 'connect' }]))).toBe(true);
    });
});
