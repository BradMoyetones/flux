import type { ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { CaseRow } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { freeCaseId } from '../../core/outputs';

/** Los casos de un nodo que elige camino: cada fila es una de sus salidas, en el mismo orden. */
export function CasesField({
    label,
    rows,
    onChange,
    help,
}: {
    label: string;
    rows: CaseRow[];
    onChange: (rows: CaseRow[]) => void;
    help?: ReactNode;
}) {
    return (
        <div role="group" aria-label={label} className="flex flex-col gap-1">
            <div className="flex h-7 items-center justify-between">
                <span className="text-muted-foreground">{label}</span>
                <Button
                    variant="ghost"
                    size="xs"
                    className="-mr-2"
                    onClick={() => onChange([...rows, { id: freeCaseId(rows), value: '' }])}
                >
                    <Plus />
                    Añadir
                </Button>
            </div>
            {rows.map((row, i) => (
                <div key={row.id} className="flex items-center gap-1">
                    <Input
                        value={row.value}
                        onChange={(e) =>
                            onChange(rows.map((other, j) => (j === i ? { ...other, value: e.target.value } : other)))
                        }
                        placeholder={`Caso ${i + 1}`}
                        aria-label={`Caso ${i + 1}`}
                    />
                    <Button
                        variant="destructive"
                        size="icon-sm"
                        aria-label={`Quitar ${row.value || `el caso ${i + 1}`}`}
                        onClick={() => onChange(rows.filter((_, j) => j !== i))}
                    >
                        <Trash2 />
                    </Button>
                </div>
            ))}
            {help}
        </div>
    );
}
