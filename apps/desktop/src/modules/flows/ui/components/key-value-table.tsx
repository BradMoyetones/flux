import { useState, type ReactNode } from 'react';
import { List, Paperclip, Table2, Trash } from 'lucide-react';
import { cn } from 'cn';
import { api, type KeyValueRow } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Checkbox } from '@flux/ui/checkbox';
import { Textarea } from '@flux/ui/textarea';
import { fitsInLines, fromLines, toLines } from '../../core/rows';
import { ExpressionInput } from '../../plugins/expression/expression-field';

/** Una fila de la tabla: casilla, clave, valor, descripción (si hay sitio) y botón. */
const ROW =
    'group/row grid min-h-[30px] grid-cols-[30px_minmax(64px,2fr)_minmax(0,3fr)_30px] items-center border-t first:border-t-0 @min-[560px]:grid-cols-[30px_minmax(0,2fr)_minmax(0,3fr)_minmax(0,2fr)_30px]';
const CELL =
    'h-[30px] w-full min-w-0 rounded-none border-0 border-l bg-transparent px-2 text-xs outline-none placeholder:text-muted-foreground/75 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset dark:bg-transparent';
const VALUE = `${CELL} flex px-0 items-center font-sans focus-within:border-border focus-within:ring-2 focus-within:ring-inset [&>.cm-editor]:min-w-0 [&>.cm-editor]:flex-1`;
/** La descripción solo cabe con sitio. */
const EXTRA = 'hidden @min-[560px]:block';

/** El marco de una tabla de clave y valor. Las filas van con `TableRow`. */
export function RowsTable({ label, children }: { label: string; children: ReactNode }) {
    return (
        <div className="@container" role="group" aria-label={label}>
            <div className="overflow-hidden rounded-lg border">{children}</div>
        </div>
    );
}

export function TableRow({
    start,
    name,
    value,
    note,
    end,
    off = false,
}: {
    start?: ReactNode;
    name: ReactNode;
    value: ReactNode;
    note?: ReactNode;
    end?: ReactNode;
    /** No se usa: se ve apagada. */
    off?: boolean;
}) {
    const dim = off && 'opacity-45';
    return (
        <div className={ROW}>
            <span className="grid place-items-center">{start}</span>
            <div className={cn('min-w-0', dim)}>{name}</div>
            <div className={cn('flex min-w-0 items-center', dim)}>{value}</div>
            <div className={cn('min-w-0', EXTRA, dim)}>{note}</div>
            <span className="grid place-items-center">{end}</span>
        </div>
    );
}

/** Un texto que no se edita, con la forma de una celda. */
export function TableText({ children, title }: { children: ReactNode; title?: string }) {
    return (
        <span
            title={title}
            className="block h-[30px] w-full min-w-0 truncate border-l px-2 text-xs leading-[30px] text-muted-foreground select-text"
        >
            {children}
        </span>
    );
}

/** El título de una tabla, con lo que se puede hacer con ella. */
export function TableBar({ label, children }: { label: ReactNode; children?: ReactNode }) {
    return (
        <div className="mb-1 flex min-h-6 items-center justify-between gap-2">
            <span className="text-muted-foreground">{label}</span>
            {children}
        </div>
    );
}

/**
 * Lista ordenada de clave y valor. Una fila apagada se conserva, pero no se usa. La última está vacía:
 * al escribir en ella se añade. También se puede editar como texto, para pegar muchas de una vez.
 */
export function KeyValueTable({
    label,
    rows,
    files,
    onChange,
    help,
}: {
    label: string;
    rows: KeyValueRow[];
    /** El valor puede ser un archivo. */
    files: boolean;
    onChange: (rows: KeyValueRow[]) => void;
    help?: ReactNode;
}) {
    /** Lo escrito, tal cual: volver a generarlo a cada letra movería el cursor. */
    const [bulk, setBulk] = useState<string | null>(null);
    const lines = fitsInLines(rows);

    const change = (index: number, patch: Partial<KeyValueRow>) =>
        onChange(
            index === rows.length
                ? [...rows, { key: '', value: '', enabled: true, ...patch }]
                : rows.map((row, i) => (i === index ? { ...row, ...patch } : row))
        );

    const toggleFile = async (index: number) => {
        if (rows[index].file) return change(index, { file: false, value: '' });
        const path = await api.dialog.open({ multiple: false });
        if (path) change(index, { file: true, value: path });
    };

    return (
        <div>
            <TableBar label={label}>
                <Button
                    variant="ghost"
                    size="xs"
                    className="-mr-2"
                    disabled={!lines && bulk === null}
                    title={lines ? undefined : 'Una fila tiene saltos de línea y no cabe en una'}
                    onClick={() => setBulk(bulk === null ? toLines(rows) : null)}
                >
                    {bulk === null ? <List /> : <Table2 />}
                    {bulk === null ? 'Editar en bloque' : 'Tabla'}
                </Button>
            </TableBar>
            {bulk !== null ? (
                <>
                    <Textarea
                        autoFocus
                        aria-label={`${label}, una por línea`}
                        value={bulk}
                        spellCheck={false}
                        onChange={(e) => {
                            setBulk(e.target.value);
                            onChange(fromLines(e.target.value, rows));
                        }}
                        className="min-h-40 font-mono md:text-xs"
                    />
                    <p className="mt-1 text-xs text-muted-foreground">
                        Una por línea, <Code>clave: valor</Code>. Con <Code>{'//'}</Code> delante queda apagada.
                    </p>
                </>
            ) : (
                <RowsTable label={label}>
                    <div className={cn(ROW, 'min-h-[26px] bg-muted/45 text-xs leading-[26px] text-muted-foreground')}>
                        <span />
                        <span className="px-2">Clave</span>
                        <span className="border-l px-2">Valor</span>
                        <span className={cn('border-l px-2', EXTRA)}>Descripción</span>
                        <span />
                    </div>
                    {[...rows, null].map((row, i) => {
                        const name = row?.key || `la fila ${i + 1}`;
                        return (
                            <TableRow
                                // Por posición: la última pasa a ser una más sin perder el cursor.
                                key={i}
                                off={row?.enabled === false}
                                start={
                                    row && (
                                        <Checkbox
                                            aria-label={`Usar ${name}`}
                                            checked={row.enabled !== false}
                                            onCheckedChange={(enabled) => change(i, { enabled: enabled === true })}
                                        />
                                    )
                                }
                                name={
                                    <input
                                        value={row?.key ?? ''}
                                        onChange={(e) => change(i, { key: e.target.value })}
                                        placeholder={row ? 'Clave' : 'Añadir…'}
                                        aria-label={`Clave de la fila ${i + 1}`}
                                        spellCheck={false}
                                        className={CELL}
                                    />
                                }
                                value={
                                    <>
                                        <ExpressionInput
                                            key={row?.file ? 'file' : 'text'}
                                            value={String(row?.value ?? '')}
                                            onChange={(value) => change(i, { value })}
                                            placeholder={row?.file ? 'Ruta del archivo' : undefined}
                                            label={`Valor de la fila ${i + 1}`}
                                            className={VALUE}
                                        />
                                        {files && row && (
                                            <Button
                                                variant={row.file ? 'secondary' : 'ghost'}
                                                size="icon-xs"
                                                className="mr-1"
                                                aria-label={`Enviar un archivo en ${name}`}
                                                title="Enviar un archivo"
                                                aria-pressed={!!row.file}
                                                onClick={() => toggleFile(i)}
                                            >
                                                <Paperclip />
                                            </Button>
                                        )}
                                    </>
                                }
                                note={
                                    <input
                                        value={row?.description ?? ''}
                                        onChange={(e) => change(i, { description: e.target.value })}
                                        aria-label={`Descripción de la fila ${i + 1}`}
                                        className={CELL}
                                    />
                                }
                                end={
                                    row && (
                                        <Button
                                            variant="destructive"
                                            size="icon-xs"
                                            className="opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
                                            aria-label={`Quitar ${name}`}
                                            onClick={() => onChange(rows.filter((_, other) => other !== i))}
                                        >
                                            <Trash />
                                        </Button>
                                    )
                                }
                            />
                        );
                    })}
                </RowsTable>
            )}
            {help && <div className="mt-1">{help}</div>}
        </div>
    );
}

export function Code({ children }: { children: ReactNode }) {
    return <code className="rounded-sm bg-muted px-1 font-mono text-[11px] text-foreground">{children}</code>;
}
