import { useEffect, useState } from 'react';
import { VscChromeClose, VscChromeMaximize, VscChromeMinimize, VscChromeRestore } from 'react-icons/vsc';
import { cn } from 'cn';
import { api } from '@flux/api';
import { isMac } from '@/shared/utils/platform';

const BUTTON = 'grid w-11 cursor-default place-items-center outline-none focus-visible:bg-foreground/10';

/** Minimizar, ampliar y cerrar. En macOS los dibuja el sistema. */
export function WindowControls() {
    return isMac() ? null : <Controls />;
}

function Controls() {
    const [maximized, setMaximized] = useState(false);
    const appWindow = api.window.getCurrentWindow();

    useEffect(() => {
        const read = () => appWindow.isMaximized().then(setMaximized).catch(console.error);
        read();
        const stop = appWindow.onResized(read);
        return () => void stop.then((unlisten) => unlisten());
    }, []);

    const run = (action: Promise<void>) => void action.catch(console.error);
    return (
        <div className="flex self-stretch text-muted-foreground">
            <button
                type="button"
                tabIndex={-1}
                aria-label="Minimizar"
                className={cn(BUTTON, 'hover:bg-foreground/5')}
                onClick={() => run(appWindow.minimize())}
            >
                <VscChromeMinimize className="size-4" />
            </button>
            <button
                type="button"
                tabIndex={-1}
                aria-label={maximized ? 'Restaurar' : 'Ampliar'}
                className={cn(BUTTON, 'hover:bg-foreground/5')}
                onClick={() => run(appWindow.toggleMaximize())}
            >
                {maximized ? <VscChromeRestore className="size-4" /> : <VscChromeMaximize className="size-4" />}
            </button>
            <button
                type="button"
                tabIndex={-1}
                aria-label="Cerrar"
                className={cn(BUTTON, 'hover:bg-red-600 hover:text-white')}
                onClick={() => run(appWindow.close())}
            >
                <VscChromeClose className="size-4" />
            </button>
        </div>
    );
}
