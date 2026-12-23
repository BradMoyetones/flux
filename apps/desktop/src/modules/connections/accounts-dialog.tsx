import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@flux/ui/dialog';
import { wordsFor, type Connector } from './connector';

/** Las cuentas de un conector sin salir del flujo. */
export function AccountsDialog({
    connector: { name, noun, Accounts },
    ...props
}: {
    connector: Connector;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    const words = wordsFor(noun);
    return (
        <Dialog {...props}>
            <DialogContent className="max-h-[85vh] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>
                        {words.Many} de {name}
                    </DialogTitle>
                    <DialogDescription>{words.shared}</DialogDescription>
                </DialogHeader>
                <Accounts />
            </DialogContent>
        </Dialog>
    );
}
