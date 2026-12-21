import { useEffect, useState } from 'react';
import { RotateCcw, Shuffle, Square } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { useTabId } from '@/shared/state/tab-context';
import { alternative, stop, switchModel } from '../../stores/chat-actions';
import { useChat } from '../../stores/chat-store';
import { useChatEnv } from './use-chat-env';

/** Pasado esto, se explica por qué no llega nada: los modelos gratis pueden tardar más de un minuto. */
const SLOW = 8;

/** Lo que pasa mientras el modelo no enseña nada: trabaja, tarda o se le va a volver a pedir. */
export function Progress() {
    const waiting = useChat((s) => s.waiting);
    const [since] = useState(Date.now);
    const [now, setNow] = useState(Date.now);
    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 500);
        return () => clearInterval(timer);
    }, []);

    const left = waiting ? Math.ceil((waiting.at - now) / 1000) : 0;
    const seconds = Math.round((now - since) / 1000);
    if (waiting) {
        return (
            <div className="ai-in">
                <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
                    <RotateCcw className="mt-px size-3.5 shrink-0" />
                    <span>
                        {waiting.reason}. {left > 0 ? `Vuelvo a intentarlo en ${left} s` : 'Intentándolo otra vez…'}{' '}
                        <span className="tabular-nums">
                            ({waiting.attempt} de {waiting.of})
                        </span>
                    </span>
                </p>
                <WayOut />
            </div>
        );
    }
    return (
        <div className="ai-in">
            <p className="shimmer w-fit text-xs">
                {seconds < SLOW ? 'Trabajando…' : `El modelo está tardando en contestar · ${seconds} s`}
            </p>
            {seconds >= SLOW && <WayOut />}
        </div>
    );
}

/** No hay por qué quedarse esperando: parar o pedírselo a otro. */
function WayOut() {
    const tabId = useTabId();
    const env = useChatEnv();
    const other = alternative(tabId);
    return (
        <div className="mt-2 flex flex-wrap gap-1.5">
            <Button size="xs" variant="outline" onClick={() => stop(tabId)}>
                <Square />
                Detener
            </Button>
            {other && (
                <Button size="xs" variant="outline" onClick={() => switchModel(tabId, env, other.id)}>
                    <Shuffle />
                    Probar con {other.label}
                </Button>
            )}
        </div>
    );
}
