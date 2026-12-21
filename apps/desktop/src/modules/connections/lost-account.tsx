import { TriangleAlert } from 'lucide-react';
import { isLost, wordsFor, type Connector } from './connector';

/** En la tarjeta de un nodo: su cuenta no está conectada aquí, antes de que falle al ejecutarse. */
export function LostAccount({ connector, value, onFix }: { connector: Connector; value: string; onFix: () => void }) {
    const accounts = connector.useAccounts();
    if (!isLost(connector, accounts, value)) return null;
    const words = wordsFor(connector.noun);

    return (
        <div className="flex items-center gap-1.5 border-t px-2.5 py-1.5 text-xs">
            <TriangleAlert className="size-3.5 shrink-0 text-warning" />
            <span className="min-w-0 flex-1 truncate" title={value || undefined}>
                {value ? words.lost : words.unset}
            </span>
            <button
                type="button"
                className="nodrag shrink-0 rounded-sm text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                onClick={onFix}
            >
                {!accounts.length ? 'Conectar' : value ? 'Cambiar' : 'Elegir'}
            </button>
        </div>
    );
}
