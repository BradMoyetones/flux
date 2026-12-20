import { FolderOpen } from 'lucide-react';
import { api } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Tip } from '@/components/tip';
import type { CustomFieldProps } from './config-form';

/** La ruta de una carpeta: se elige o se pega. */
export function FolderField({ id, value, onChange }: CustomFieldProps) {
    const browse = async () => {
        const folder = await api.dialog.open({ directory: true, multiple: false, defaultPath: value || undefined });
        if (folder) onChange({ folder });
    };
    return (
        <div className="flex gap-1">
            <Input
                id={id}
                value={value}
                onChange={(e) => onChange({ folder: e.target.value })}
                className="min-w-0 flex-1"
            />
            <Tip text="Elegir una carpeta">
                <Button variant="outline" size="icon" aria-label="Elegir una carpeta" onClick={browse}>
                    <FolderOpen />
                </Button>
            </Tip>
        </div>
    );
}
