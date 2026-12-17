import type { NodeRunData } from '@flux/api';

/** Qué recibió y qué devolvió un nodo. */
export function NodeRunView({
    input,
    output,
    error,
    wide,
}: Partial<NodeRunData> & {
    /** Los datos van uno al lado del otro y sin barra propia. */
    wide?: boolean;
}) {
    return (
        <div
            className={
                wide
                    ? 'grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-2 [&_[role=alert]]:col-span-full [&_dl]:max-h-none'
                    : 'flex flex-col gap-3'
            }
        >
            {error && (
                <p role="alert" className="rounded-md bg-destructive/10 p-2 text-xs wrap-break-word text-destructive">
                    {error}
                </p>
            )}
            <Data title="Devolvió" value={output} />
            <Data title="Recibió" value={input} />
        </div>
    );
}

function Data({ title, value }: { title: string; value: unknown }) {
    if (value === null || value === undefined) return null;
    const entries: [string, unknown][] =
        typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [['', value]];
    return (
        <section aria-label={title}>
            <h4 className="mb-1 text-xs font-semibold">{title}</h4>
            <dl className="flex max-h-96 flex-col gap-2 overflow-auto rounded-md bg-muted p-2 font-mono text-[11px] select-text">
                {entries.map(([key, item]) => (
                    <div key={key}>
                        {key && <dt className="text-muted-foreground">{key}</dt>}
                        {/* Un texto se muestra tal cual: una página dentro de un JSON no se puede leer. */}
                        <dd className="wrap-anywhere whitespace-pre-wrap">
                            {typeof item === 'string' ? item || '(vacío)' : JSON.stringify(item, null, 2)}
                        </dd>
                    </div>
                ))}
            </dl>
        </section>
    );
}
