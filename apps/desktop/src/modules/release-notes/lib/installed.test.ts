import { beforeEach, describe, expect, it, vi } from 'vitest';

const config = vi.hoisted(() => ({ getConfig: vi.fn(), patchConfig: vi.fn() }));
const open = vi.hoisted(() => vi.fn());
vi.mock('@flux/api', () => ({ api: { config } }));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: async () => '3.1.0' }));
vi.mock('@/shared/state/tabs', () => ({ tabActions: { open } }));

import { showNotesAfterUpdate } from './installed';

describe('showNotesAfterUpdate', () => {
    beforeEach(() => vi.clearAllMocks());

    it('opens the notes once after an update, coming from a version without the field too', async () => {
        config.getConfig.mockResolvedValue({ lastVersion: '' });
        await showNotesAfterUpdate(false);
        expect(config.patchConfig).toHaveBeenCalledWith({ lastVersion: '3.1.0' });
        expect(open).toHaveBeenCalledWith('/release-notes');
    });

    it('does nothing when the version did not change', async () => {
        config.getConfig.mockResolvedValue({ lastVersion: '3.1.0' });
        await showNotesAfterUpdate(false);
        expect(config.patchConfig).not.toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });

    it('only remembers the version on a fresh install, which has the onboarding', async () => {
        config.getConfig.mockResolvedValue({ lastVersion: '' });
        await showNotesAfterUpdate(true);
        expect(config.patchConfig).toHaveBeenCalledWith({ lastVersion: '3.1.0' });
        expect(open).not.toHaveBeenCalled();
    });
});
