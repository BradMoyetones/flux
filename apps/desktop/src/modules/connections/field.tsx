import type { ReactNode } from 'react';
import { Label } from '@flux/ui/label';

/** Un campo de los formularios para conectar algo. */
export function Field({ id, label, children }: { id: string; label: ReactNode; children: ReactNode }) {
    return (
        <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor={id} className="gap-1 text-xs">
                {label}
            </Label>
            {children}
        </div>
    );
}
