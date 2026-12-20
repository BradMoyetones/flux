import { useState } from 'react';
import { Search } from 'lucide-react';
import { cn } from 'cn';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@flux/ui/input-group';
import { Item, ItemContent, ItemDescription, ItemFooter, ItemMedia, ItemTitle } from '@flux/ui/item';
import { plain } from '@/shared/utils/plain';
import { TONE_DOT, wordsFor } from './connector';
import { ConnectorLogo } from './connector-logo';
import { ConnectorPage } from './connector-page';
import { useConnections, type Connection } from './connectors';

/** Lo que se puede conectar y lo ya conectado, o la página de uno (`open`). */
export function ConnectionsSection({ open, onOpen }: { open?: string; onOpen: (connector: string) => void }) {
    const connections = useConnections();
    const [query, setQuery] = useState('');

    const opened = connections.find((c) => c.connector.id === open);
    if (opened) return <ConnectorPage connector={opened.connector} />;

    const text = plain(query.trim());
    const found = connections.filter(({ connector: c }) =>
        plain(`${c.name} ${c.summary} ${c.keywords}`).includes(text)
    );
    const groups = [
        { title: 'Tus conexiones', items: found.filter((c) => c.accounts.length > 0) },
        { title: 'Disponibles', items: found.filter((c) => !c.accounts.length) },
    ].filter((group) => group.items.length);

    return (
        <>
            <div className="flex flex-wrap items-end justify-between gap-3 px-1">
                <p className="max-w-prose text-xs text-muted-foreground">
                    Los servicios que usan tus flujos. Se conectan una vez y sirven para todos.
                </p>
                <InputGroup className="w-56">
                    <InputGroupAddon>
                        <Search className="size-3.5" />
                    </InputGroupAddon>
                    <InputGroupInput
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Buscar conexiones"
                        aria-label="Buscar conexiones"
                    />
                </InputGroup>
            </div>
            {groups.map(({ title, items }) => (
                <section key={title}>
                    <h2 className="mb-1.5 px-1 font-medium">{title}</h2>
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2">
                        {items.map((connection) => (
                            <ConnectorCard
                                key={connection.connector.id}
                                {...connection}
                                onOpen={() => onOpen(connection.connector.id)}
                            />
                        ))}
                    </div>
                </section>
            ))}
            {!groups.length && (
                <p className="py-10 text-center text-xs text-muted-foreground">
                    Ninguna conexión coincide con «{query.trim()}».
                </p>
            )}
        </>
    );
}

function ConnectorCard({ connector, accounts, onOpen }: Connection & { onOpen: () => void }) {
    // Con varias cuentas manda la que necesita atención.
    const shown =
        accounts.find((a) => a.tone === 'danger') ?? accounts.find((a) => a.tone === 'success') ?? accounts[0];
    return (
        <Item asChild variant="outline" className="items-start bg-card text-left hover:bg-accent/50">
            <button type="button" onClick={onOpen}>
                <ItemMedia>
                    <ConnectorLogo logo={connector.logo} />
                </ItemMedia>
                <ItemContent>
                    <ItemTitle>{connector.name}</ItemTitle>
                    <ItemDescription className="line-clamp-none text-xs">{connector.summary}</ItemDescription>
                </ItemContent>
                <ItemFooter className="justify-start gap-1.5 text-xs text-muted-foreground">
                    {shown ? (
                        <>
                            <span className={cn('size-2 shrink-0 rounded-full', TONE_DOT[shown.tone])} aria-hidden />
                            <span className="truncate">
                                {accounts.length > 1 && `${accounts.length} ${wordsFor(connector.noun).many} · `}
                                {shown.id}: {shown.status.toLowerCase()}
                            </span>
                        </>
                    ) : (
                        <span className="font-medium text-primary">Conectar</span>
                    )}
                </ItemFooter>
            </button>
        </Item>
    );
}
