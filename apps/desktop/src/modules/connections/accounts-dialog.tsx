import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@flux/ui/dialog';
import type { Connector } from './connector';

/** Las cuentas de un conector sin salir del flujo. */
export function AccountsDialog({
    connector: { name, Accounts },
    ...props
}: {
    connector: Connector;
    open: boolean;
    onOpenChange: (open: boolean) => void;
}) {
    return (
        <Dialog {...props}>
            <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Cuentas de {name}</DialogTitle>
                    <DialogDescription>
                        Las comparten todos los flujos. También están en Ajustes › Conexiones.
                    </DialogDescription>
                </DialogHeader>
                <Accounts />
            </DialogContent>
        </Dialog>
    );
}
