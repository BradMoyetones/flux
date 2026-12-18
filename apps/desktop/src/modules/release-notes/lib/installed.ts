import { getVersion } from '@tauri-apps/api/app';
import { api } from '@flux/api';
import { useReleaseNotesStore } from '@/shared/contexts/release-notes-store';
import { tabActions } from '@/shared/state/tabs';

/** Las notas de esta versión, aunque antes se hayan visto las de una actualización. */
export function openInstalledNotes() {
    useReleaseNotesStore.getState().setPendingNotes(null);
    tabActions.open('/release-notes');
}

/**
 * Como VS Code: la primera vez que se abre una versión nueva, sus notas en una pestaña; se cierra y no vuelve
 * hasta la siguiente. Una instalación nueva no las ve, ya tiene el onboarding.
 * `freshInstall`: si la app arrancó con el onboarding.
 */
export async function showNotesAfterUpdate(freshInstall: boolean) {
    const [{ lastVersion }, version] = await Promise.all([api.config.getConfig(), getVersion()]);
    if (lastVersion === version) return;
    await api.config.patchConfig({ lastVersion: version });
    if (!freshInstall) openInstalledNotes();
}
