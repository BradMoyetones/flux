import { Paperclip, Plus, Trash2 } from 'lucide-react';
import { api, type KeyValueRow } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Switch } from '@flux/ui/switch';

/** Lista ordenada de nombre y valor. Una fila apagada se conserva, pero no se usa. */
export function KeyValueBuilder({ label, rows, files, onChange }: {
    label: string;
    rows: KeyValueRow[];
    /** El valor puede ser un archivo. */
    files: boolean;
    onChange: (rows: KeyValueRow[]) => void;
}) {
    const change = (index: number, patch: Partial<KeyValueRow>) =>
        onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));

    const toggleFile = async (index: number) => {
        if (rows[index].file) return change(index, { file: false, value: '' });
        const path = await api.dialog.open({ multiple: false });
        if (path) change(index, { file: true, value: path });
    };

    return (
        <div role="group" aria-label={label} className="flex flex-col gap-1.5">
            {rows.map((row, i) => {
                const name = row.key || `fila ${i + 1}`;
                return (
                    <div key={i} className="flex items-center gap-1.5">
                        <Switch
                            size="sm"
                            aria-label={`Usar ${name}`}
                            checked={row.enabled !== false}
                            onCheckedChange={(enabled) => change(i, { enabled })}
                        />
                        <Input
                            value={row.key}
                            onChange={(e) => change(i, { key: e.target.value })}
                            placeholder="Nombre"
                            aria-label={`Nombre de la fila ${i + 1}`}
                            className="h-7 flex-1 font-mono text-xs"
                        />
                        <Input
                            value={String(row.value ?? '')}
                            onChange={(e) => change(i, { value: e.target.value })}
                            placeholder={row.file ? 'Ruta del archivo' : 'Valor'}
                            aria-label={`Valor de ${name}`}
                            className="h-7 flex-1 font-mono text-xs"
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
            <Button variant="outline" size="sm" onClick={() => onChange([...rows, { key: '', value: '', enabled: true }])}>
                <Plus />
                Añadir
            </Button>
        </div>
    );
}
