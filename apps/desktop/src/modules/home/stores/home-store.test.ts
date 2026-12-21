import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@flux/api', () => ({
    api: {
        workflows: {
            deleteWorkflow: async () => true,
            getWorkspaces: async () => [],
            scanWorkspaces: async () => [],
        },
    },
}));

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

it('eliminar un flujo se lleva lo que tenía sin guardar', async () => {
    localStorage.setItem('flux.draft.v1:/ws/a.flux', '{}');
    await (await open()).getState().deleteFlow('/ws/a.flux');
    expect(localStorage.getItem('flux.draft.v1:/ws/a.flux')).toBeNull();
});
