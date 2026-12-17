import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@flux/ui/dialog';
import { AccountsPanel } from './accounts-panel';

export function AccountsDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
    return (
        <Dialog {...props}>
            <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
                <DialogHeader>
                    <DialogTitle>Cuentas de WhatsApp</DialogTitle>
                    <DialogDescription>Las comparten todos los flujos.</DialogDescription>
                </DialogHeader>
                <AccountsPanel />
            </DialogContent>
        </Dialog>
    );
}
