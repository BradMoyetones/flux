import { useState, type ReactNode } from 'react';
import { api, type NodeSpec } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@flux/ui/dialog';
import { Textarea } from '@flux/ui/textarea';
import { errorMessage } from '@/shared/utils/error-message';
import { defaultConfig } from '../../plugins/specs';

/** Rellena un nodo pegando un texto, si su descripción lo permite. */
export function ImportDialog({
    spec,
    onImport,
    children,
}: {
    spec: NodeSpec;
    onImport: (config: Record<string, unknown>) => void;
    /** El botón que lo abre. */
    children: ReactNode;
}) {
    const [open, setOpen] = useState(false);
    const [text, setText] = useState('');
    const [error, setError] = useState<string | null>(null);
    if (!spec.import) return null;

    const submit = async () => {
        try {
            onImport({ ...defaultConfig(spec), ...await api.nodes.import(spec.type, text) });
            setOpen(false);
            setText('');
            setError(null);
        } catch (e) {
            setError(errorMessage(e));
        }
    };

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
                {children}
            </DialogTrigger>
            <DialogContent className="sm:max-w-[560px]">
                <DialogHeader>
                    <DialogTitle>{spec.import.label}</DialogTitle>
                    <DialogDescription>
                        {spec.import.help} Sustituye lo que haya en el nodo.
                    </DialogDescription>
                </DialogHeader>
                <Textarea
                    autoFocus
                    aria-label="Comando"
                    aria-invalid={!!error}
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    placeholder={spec.import.placeholder}
                    className="max-h-72 min-h-32 font-mono text-xs wrap-anywhere"
                />
                {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
                <DialogFooter>
                    <Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
                    <Button onClick={submit} disabled={!text.trim()}>Importar</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
