import { Plus, X } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';

/** El momento de ahora, como lo escribe un campo de fecha y hora. */
function now() {
    const date = new Date();
    return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** WebKit dibuja la fecha de hoy en un campo vacío, así que el campo solo aparece al poner una. */
export function DateTimeField({
    id,
    empty,
    value,
    onChange,
}: {
    id: string;
    /** Qué significa dejarlo sin fecha. */
    empty?: string;
    value: string;
    onChange: (value: string) => void;
}) {
    if (!value) {
        return (
            <span className="flex items-center gap-1">
                {empty}
                <Button id={id} variant="ghost" size="xs" className="-mr-2" onClick={() => onChange(now())}>
                    <Plus />
                    Poner fecha
                </Button>
            </span>
        );
    }
    return (
        <span className="flex items-center gap-1">
            <Input id={id} type="datetime-local" value={value} onChange={(e) => onChange(e.target.value)} />
            <Button variant="ghost" size="icon-sm" aria-label="Quitar la fecha" onClick={() => onChange('')}>
                <X />
            </Button>
        </span>
    );
}
