import { useState } from 'react';
import { api, type NodeSpec } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@flux/ui/dialog';
import { Textarea } from '@flux/ui/textarea';
import { errorMessage } from '@/shared/utils/error-message';
import { defaultConfig } from '../../plugins/specs';

/** Rellena un nodo pegando un texto, si su descripción lo permite. */
export function ImportDialog({ spec, onImport }: { spec: NodeSpec; onImport: (config: Record<string, unknown>) => void }) {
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
                <Button variant="outline" size="sm">{spec.import.label}</Button>
            </DialogTrigger>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{spec.import.label}</DialogTitle>
                    <DialogDescription>
                        Pega el comando. Sustituye toda la configuración actual del nodo.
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
