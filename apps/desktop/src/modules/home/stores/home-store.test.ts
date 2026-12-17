import { beforeEach, expect, it, vi } from 'vitest';

// El store lee localStorage al importarse: cada test lo importa limpio.
const open = async () => {
    vi.resetModules();
    return (await import('./home-store')).useHomeStore;
};

beforeEach(() => localStorage.clear());

it('recuerda la vista y el orden, y nada más', async () => {
    (await open()).setState({ view: 'grid', sort: 'name', query: 'visitas', selected: '/x' });
    expect((await open()).getState()).toMatchObject({ view: 'grid', sort: 'name', query: '', selected: null });
});

it('ignora un valor guardado que no existe', async () => {
    localStorage.setItem('flux.home.v1', JSON.stringify({ state: { view: 'mosaico', sort: 3 }, version: 0 }));
    expect((await open()).getState()).toMatchObject({ view: 'list', sort: 'recent' });
});
