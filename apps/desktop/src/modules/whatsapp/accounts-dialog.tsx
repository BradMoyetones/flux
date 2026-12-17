import type { ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@flux/ui/dialog';
import { AccountsPanel } from './accounts-panel';

export function AccountsDialog({ children }: { children: ReactNode }) {
    return (
        <Dialog>
            <DialogTrigger asChild>{children}</DialogTrigger>
            <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Cuentas de WhatsApp</DialogTitle>
                    <DialogDescription>Las cuentas se comparten entre todos los flujos.</DialogDescription>
                </DialogHeader>
                <AccountsPanel />
            </DialogContent>
        </Dialog>
    );
}
