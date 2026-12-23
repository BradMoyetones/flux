import { toast } from 'sonner';
import { create } from 'zustand';
import { api, type NewOauthAccess, type OauthFlow } from '@flux/api';
import { useUserStore } from '@/shared/stores/user-store';
import { errorMessage } from '@/shared/utils/error-message';

/** El acceso que se está conectando. Sigue aunque se cierre la ventana desde la que se pidió. */
export const useWaiting = create<{ flow: OauthFlow | null }>(() => ({ flow: null }));

/** Dice si se conectó. */
export async function connect(access: NewOauthAccess): Promise<boolean> {
    useWaiting.setState({ flow: access.flow });
    try {
        await api.oauth.connect(access);
        toast.success(`«${access.name.trim()}» está conectado`);
        return true;
    } catch (e) {
        toast.error(errorMessage(e));
        return false;
    } finally {
        useWaiting.setState({ flow: null });
    }
}

/** Con lo que ya hay guardado, también el secreto. */
export function reconnect(name: string) {
    const access = useUserStore.getState().oauth.find((a) => a.name === name);
    if (access && !useWaiting.getState().flow) void connect({ ...access, secret: '', editing: true });
}
