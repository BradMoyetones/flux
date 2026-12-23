import { Info, Workflow } from 'lucide-react';
import { Badge } from '@flux/ui/badge';
import { nodeIcon, useNodeSpecs } from '@/modules/flows/plugins/specs';
import { SectionCard } from '@/modules/settings/ui/components/controls';
import { flowTabPath } from '@/shared/router/route-meta';
import { tabActions } from '@/shared/state/tabs';
import { isLost, useConnectorUsers, wordsFor, type Connector } from './connector';
import { ConnectorLogo } from './connector-logo';

const EMPTY = 'py-1 text-xs text-muted-foreground';

/** Todo lo de un conector: sus cuentas, los nodos que lo usan y los flujos que dependen de él. */
export function ConnectorPage({ connector }: { connector: Connector }) {
    const nodes = useNodeSpecs().filter((spec) => spec.connector?.id === connector.id);
    const users = useConnectorUsers(connector.id);
    const linked = connector.useAccounts();
    const words = wordsFor(connector.noun);
    const { Accounts } = connector;

    return (
        <>
            <header className="flex items-center gap-3 px-1">
                <ConnectorLogo logo={connector.logo} large />
                <div className="min-w-0">
                    <h2 className="text-base font-semibold">{connector.name}</h2>
                    <p className="text-xs text-muted-foreground">{connector.summary}</p>
                </div>
            </header>

            <SectionCard title={words.Many} description={words.several}>
                <Accounts />
                {connector.notice && (
                    <p className="mt-3 flex gap-2 border-t pt-3 text-xs text-muted-foreground">
                        <Info className="mt-0.5 size-3.5 shrink-0" />
                        {connector.notice}
                    </p>
                )}
            </SectionCard>

            <SectionCard title="Qué puedes hacer" rows>
                {nodes.map((spec) => {
                    const Icon = nodeIcon(spec.icon);
                    const action = spec.fields.find((f) => f.key === 'action');
                    const actions = action?.kind === 'select' ? action.options.map((o) => o.label) : [];
                    return (
                        <div key={spec.type} className="flex items-start gap-2.5 py-2">
                            <Icon className="mt-0.5 size-4 shrink-0" style={{ color: spec.color }} />
                            <div className="min-w-0 flex-1">
                                <p>{spec.label}</p>
                                <p className="text-xs text-muted-foreground">
                                    {connector.where ?? (actions.length > 1 ? actions.join(' · ') : spec.description)}
                                </p>
                            </div>
                            <Badge variant="secondary">{spec.trigger ? 'Inicia el flujo' : 'Acción'}</Badge>
                        </div>
                    );
                })}
            </SectionCard>

            <SectionCard title="Flujos que lo usan" rows={!!users?.length}>
                {!users && <p className={EMPTY}>Buscando…</p>}
                {users?.length === 0 && (
                    <p className={EMPTY}>Ninguno todavía. Al guardar un flujo con uno de esos nodos aparecerá aquí.</p>
                )}
                {users?.map(({ path, name, accounts }) => (
                    <button
                        key={path}
                        type="button"
                        title={path}
                        onClick={() => tabActions.open(flowTabPath(path))}
                        className="flex min-h-9 w-full items-center gap-2 text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                        <Workflow className="size-4 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">{name}</span>
                        <span className="max-w-1/2 truncate text-xs text-muted-foreground">{accounts.join(', ')}</span>
                        {accounts.some((account) => isLost(connector, linked, account)) && (
                            <Badge variant="destructive">{words.lost}</Badge>
                        )}
                    </button>
                ))}
            </SectionCard>
        </>
    );
}
