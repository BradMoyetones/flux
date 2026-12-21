import { useState, type ReactNode } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ShapeRow } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { freeInputKey } from '../../core/inputs';
import { ExpressionInput } from '../../plugins/expression/expression-field';
import { KeyInput } from './key-input';

const TYPES: Record<ShapeRow['type'], string> = { text: 'Texto', number: 'Número', toggle: 'Sí o no', list: 'Lista' };

/** Los datos que devuelve un nodo: cómo se llama cada uno, de qué tipo es y qué significa. */
export function ShapeField({
    label,
    rows,
    onChange,
    help,
}: {
    label: string;
    rows: ShapeRow[];
    onChange: (rows: ShapeRow[]) => void;
    help?: ReactNode;
}) {
    const [added, setAdded] = useState<string>();
    const change = (index: number, patch: Partial<ShapeRow>) =>
        onChange(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
    const rename = (index: number, key: string) => {
        if (rows.some((row) => row.key === key)) toast.error(`Ya hay otro dato llamado "${key}"`);
        else change(index, { key });
    };
    const add = () => {
        const key = freeInputKey(rows);
        setAdded(key);
        onChange([...rows, { key, type: 'text', help: '' }]);
    };

    return (
        <div role="group" aria-label={label} className="flex flex-col gap-2">
            <div className="flex h-7 items-center justify-between">
                <span className="text-[13px] text-muted-foreground">{label}</span>
                <Button variant="ghost" size="xs" className="-mr-2" onClick={add}>
                    <Plus />
                    Añadir
                </Button>
            </div>
            {rows.map((row, i) => (
                <div key={i} className="flex flex-col gap-1.5 rounded-md border p-1.5">
                    <div className="flex items-center gap-1">
                        <KeyInput
                            key={row.key}
                            value={row.key}
                            autoFocus={row.key === added}
                            onChange={(key) => rename(i, key)}
                        />
                        <Select
                            value={row.type}
                            onValueChange={(type) => change(i, { type: type as ShapeRow['type'] })}
                        >
                            <SelectTrigger aria-label={`Tipo de ${row.key}`} className="w-26 shrink-0">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {Object.entries(TYPES).map(([type, name]) => (
                                    <SelectItem key={type} value={type}>
                                        {name}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Button
                            variant="destructive"
                            size="icon-sm"
                            aria-label={`Quitar ${row.key}`}
                            onClick={() => onChange(rows.filter((_, other) => other !== i))}
                        >
                            <Trash2 />
                        </Button>
                    </div>
                    <ExpressionInput
                        value={row.help}
                        onChange={(help) => change(i, { help })}
                        placeholder="Qué es, si el nombre no basta"
                        label={`Qué es ${row.key}`}
                        className="font-sans"
                    />
                </div>
            ))}
            {help}
        </div>
    );
}
