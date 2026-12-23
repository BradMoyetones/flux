import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@flux/ui/button';
import { Tip } from '@/components/tip';

/** Copia un texto. Se pide al pulsar: así no hay que tenerlo listo mientras todavía se escribe. */
export function CopyButton({ text, label, className }: { text: () => string; label: string; className?: string }) {
    const copy = () =>
        navigator.clipboard.writeText(text()).then(
            () => toast.success('Copiado'),
            () => toast.error('No se pudo copiar')
        );
    return (
        <Tip text={label}>
            <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={label}
                onClick={copy}
                className={className}
            >
                <Copy />
            </Button>
        </Tip>
    );
}
