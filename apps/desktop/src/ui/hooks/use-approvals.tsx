import { useEffect } from 'react';
import { ShieldQuestion } from 'lucide-react';
import { toast } from 'sonner';
import { api, APPROVALS_EVENT, type Approval } from '@flux/api';
import { Button } from '@flux/ui/button';
import {
    CustomToast,
    CustomToastActions,
    CustomToastContent,
    CustomToastDescription,
    CustomToastHeader,
    CustomToastIcon,
    CustomToastTitle,
} from '@/components/custom-toast';
import { errorMessage } from '@/shared/utils/error-message';

/** Enseña, en cualquier pestaña, lo que un agente espera que la persona apruebe. */
export function useApprovals() {
    useEffect(() => {
        let shown: string[] = [];
        const show = (approvals: Approval[]) => {
            const ids = approvals.map((a) => a.id);
            shown.filter((id) => !ids.includes(id)).forEach((id) => toast.dismiss(id));
            approvals.filter((a) => !shown.includes(a.id)).forEach(ask);
            shown = ids;
        };
        const stop = api.events.listen<Approval[]>(APPROVALS_EVENT, ({ payload }) => show(payload));
        // Las que ya esperaban: la ventana pudo recargarse.
        stop.then(() => api.approvals.list())
            .then(show)
            .catch(console.error);
        return () => {
            stop.then((unlisten) => unlisten()).catch(console.error);
            show([]);
        };
    }, []);
}

function ask(approval: Approval) {
    // Al responder, el aviso se va con la lista nueva que manda Rust.
    const answer = (allowed: boolean) =>
        api.approvals
            .answer(approval.id, allowed)
            .then((waiting) => {
                if (!waiting) toast.info('El flujo ya no esperaba esa respuesta');
            })
            .catch((error) => toast.error('No se pudo responder', { description: errorMessage(error) }));
    toast.custom(() => <ApprovalToast approval={approval} onAnswer={answer} />, {
        id: approval.id,
        duration: Infinity,
        dismissible: false,
    });
}

function ApprovalToast({ approval, onAnswer }: { approval: Approval; onAnswer: (allowed: boolean) => void }) {
    const { agent, flow, tool, acts, input, minutes } = approval;
    const given = Object.entries(input ?? {});
    return (
        <CustomToast role="group" aria-label={`Permiso para «${tool}»`}>
            <CustomToastHeader>
                <CustomToastIcon>
                    <ShieldQuestion className="size-4 text-primary" />
                </CustomToastIcon>
                <CustomToastContent className="min-w-0">
                    <CustomToastTitle>
                        «{agent}» quiere usar «{tool}»
                    </CustomToastTitle>
                    <CustomToastDescription>
                        En el flujo «{flow}».
                        {acts.length > 0 && ` Al usarla se ejecuta ${acts.map((label) => `«${label}»`).join(' y ')}.`}
                    </CustomToastDescription>
                    {given.length > 0 && (
                        <dl
                            className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-md border bg-muted/50 p-2 text-xs"
                            tabIndex={0}
                        >
                            {given.map(([key, value]) => (
                                <div key={key}>
                                    <dt className="text-muted-foreground">{key}</dt>
                                    <dd className="whitespace-pre-wrap wrap-anywhere">
                                        {typeof value === 'string' ? value : JSON.stringify(value)}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                    )}
                    <p className="text-[11px] text-muted-foreground">
                        Sin respuesta en {minutes} {minutes === 1 ? 'minuto' : 'minutos'}, cuenta como un no.
                    </p>
                </CustomToastContent>
            </CustomToastHeader>
            <CustomToastActions>
                <Button variant="outline" size="sm" onClick={() => onAnswer(false)}>
                    No permitir
                </Button>
                <Button size="sm" onClick={() => onAnswer(true)}>
                    Permitir
                </Button>
            </CustomToastActions>
        </CustomToast>
    );
}
