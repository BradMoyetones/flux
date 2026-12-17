import type { ReactNode } from 'react';
import { Paperclip, Plus, Trash2 } from 'lucide-react';
import { api, type KeyValueRow } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Switch } from '@flux/ui/switch';

/** Lista ordenada de nombre y valor. Una fila apagada se conserva, pero no se usa. */
export function KeyValueBuilder({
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
    const change = (index: number, patch: Partial<KeyValueRow>) =>
        onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

    const toggleFile = async (index: number) => {
        if (rows[index].file) return change(index, { file: false, value: '' });
        const path = await api.dialog.open({ multiple: false });
        if (path) change(index, { file: true, value: path });
    };

    return (
        <div role="group" aria-label={label} className="flex flex-col gap-1">
            <div className="flex h-7 items-center justify-between">
                <span className="text-muted-foreground">{label}</span>
                <Button
                    variant="ghost"
                    size="xs"
                    className="-mr-2"
                    onClick={() => onChange([...rows, { key: '', value: '', enabled: true }])}
                >
                    <Plus />
                    Añadir
                </Button>
            </div>
            {rows.map((row, i) => {
                const name = row.key || `fila ${i + 1}`;
                return (
                    <div key={i} className="flex items-center gap-1">
                        <Switch
                            size="sm"
                            className="mr-1"
                            aria-label={`Usar ${name}`}
                            checked={row.enabled !== false}
                            onCheckedChange={(enabled) => change(i, { enabled })}
                        />
                        <Input
                            value={row.key}
                            onChange={(e) => change(i, { key: e.target.value })}
                            placeholder="Nombre"
                            aria-label={`Nombre de la fila ${i + 1}`}
                            className="w-24 shrink-0 px-2 md:text-xs"
                        />
                        <Input
                            value={String(row.value ?? '')}
                            onChange={(e) => change(i, { value: e.target.value })}
                            placeholder={row.file ? 'Ruta del archivo' : 'Valor'}
                            aria-label={`Valor de ${name}`}
                            title={String(row.value ?? '')}
                            className="px-2 font-mono md:text-xs"
                        />
                        {files && (
                            <Button
                                variant={row.file ? 'secondary' : 'ghost'}
                                size="icon-sm"
                                aria-label={`Enviar un archivo en ${name}`}
                                aria-pressed={!!row.file}
                                onClick={() => toggleFile(i)}
                            >
                                <Paperclip />
                            </Button>
                        )}
                        <Button
                            variant="destructive"
                            size="icon-sm"
                            aria-label={`Quitar ${name}`}
                            onClick={() => onChange(rows.filter((_, other) => other !== i))}
                        >
                            <Trash2 />
                        </Button>
                    </div>
                );
            })}
            {help}
        </div>
    );
}
