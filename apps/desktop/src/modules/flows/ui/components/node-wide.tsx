import type { ReactNode } from 'react';
import { Minimize2, Play } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { Dialog, DialogContent, DialogTitle } from '@flux/ui/dialog';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@flux/ui/resizable';
import { Spinner } from '@flux/ui/spinner';
import { Tip } from '@/components/tip';

/** Un nodo en grande: lo que se le pide a la izquierda y lo que devuelve a la derecha. Escape vuelve al panel. */
export function NodeWide({
    title,
    name,
    run,
    onRun,
    onClose,
    form,
    result,
}: {
    title: ReactNode;
    /** Su nombre en las expresiones. */
    name: string;
    /** El botón de probarlo. */
    run: ReactNode;
    onRun: () => void;
    onClose: () => void;
    form: ReactNode;
    result: ReactNode;
}) {
    return (
        <Dialog open onOpenChange={(open) => !open && onClose()}>
            <DialogContent
                showCloseButton={false}
                aria-describedby={undefined}
                className="flex h-[min(800px,calc(100vh-48px))] w-[min(1240px,calc(100vw-48px))] max-w-none flex-col gap-0 overflow-hidden bg-background p-0 sm:max-w-none"
                // Con una lista de sugerencias abierta, Escape la cierra a ella.
                onEscapeKeyDown={(event) => {
                    if (document.querySelector('.cm-tooltip-autocomplete')) event.preventDefault();
                }}
                // Los paneles cancelan el toque en su separador, y el diálogo lo toma por uno de fuera.
                onPointerDownOutside={(event) => {
                    if ((event.target as Element).closest('[data-slot=dialog-content]')) event.preventDefault();
                }}
                // El editor de código usa la misma tecla para añadir una línea.
                onKeyDownCapture={(event) => {
                    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
                    event.preventDefault();
                    event.stopPropagation();
                    onRun();
                }}
            >
                <div className="flex h-9 shrink-0 items-center gap-1.5 border-b pr-1 pl-3">
                    <DialogTitle className="flex min-w-0 items-center gap-1.5 text-sm leading-normal">
                        {title}
                    </DialogTitle>
                    <span className="truncate font-mono text-xs text-muted-foreground">{`{{${name}}}`}</span>
                    <div className="flex-1" />
                    {run}
                    <Tip text="Volver al panel" keys="esc">
                        <Button variant="ghost" size="icon-sm" aria-label="Volver al panel" onClick={onClose}>
                            <Minimize2 />
                        </Button>
                    </Tip>
                </div>
                <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
                    <ResizablePanel id="request" defaultSize="54%" minSize={320}>
                        {form}
                    </ResizablePanel>
                    <ResizableHandle />
                    <ResizablePanel id="response" minSize={320}>
                        {result}
                    </ResizablePanel>
                </ResizablePanelGroup>
            </DialogContent>
        </Dialog>
    );
}

/** Lo que se ve a la derecha mientras no hay resultado. */
export function Waiting({ running }: { running: boolean }) {
    return (
        <div
            role="status"
            className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center text-muted-foreground"
        >
            {running ? <Spinner aria-hidden /> : <Play className="size-4" />}
            {running ? 'Enviando…' : 'Pulsa «Probar» para enviar la petición y ver aquí la respuesta.'}
        </div>
    );
}
