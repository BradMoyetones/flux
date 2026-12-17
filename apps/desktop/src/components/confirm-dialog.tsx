import { create } from 'zustand';
import { Button } from '@flux/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@flux/ui/dialog';

interface Question {
    title: string;
    message: string;
    /** Qué hace el botón rojo. */
    action: string;
}

const useStore = create<{ question: Question | null; open: boolean; answer: (accepted: boolean) => void }>(() => ({
    question: null,
    open: false,
    answer: () => {},
}));

/** Pregunta antes de hacer algo que no se puede deshacer. */
export function confirmAction(question: Question): Promise<boolean> {
    // Si ya había una pregunta abierta, nadie la va a contestar.
    useStore.getState().answer(false);
    return new Promise((resolve) =>
        useStore.setState({
            question,
            open: true,
            answer: (accepted) => {
                // El texto se queda mientras el diálogo se cierra.
                useStore.setState({ open: false, answer: () => {} });
                resolve(accepted);
            },
        })
    );
}

export function ConfirmDialog() {
    const { question, open, answer } = useStore();
    return (
        <Dialog open={open} onOpenChange={(next) => !next && answer(false)}>
            <DialogContent role="alertdialog" showCloseButton={false} className="sm:max-w-sm">
                <DialogHeader>
                    <DialogTitle>{question?.title}</DialogTitle>
                    <DialogDescription>{question?.message}</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                    <Button variant="outline" onClick={() => answer(false)}>
                        Cancelar
                    </Button>
                    <Button variant="destructive" onClick={() => answer(true)}>
                        {question?.action}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
