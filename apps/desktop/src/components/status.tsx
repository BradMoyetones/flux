import { AlertCircle, Ban, CheckCircle2, CircleDashed, LoaderCircle, MinusCircle, type LucideIcon } from 'lucide-react';
import { cn } from 'cn';
import type { NodeStatus, RunStatus } from '@flux/api';

type AnyStatus = NodeStatus | RunStatus;

const STATUS: Record<AnyStatus, { icon: LucideIcon; tone: string; text: string }> = {
    pending: { icon: CircleDashed, tone: 'text-muted-foreground', text: 'En espera' },
    running: { icon: LoaderCircle, tone: 'animate-spin text-primary', text: 'En marcha' },
    success: { icon: CheckCircle2, tone: 'text-success', text: 'Completado' },
    error: { icon: AlertCircle, tone: 'text-destructive', text: 'Error' },
    cancelled: { icon: Ban, tone: 'text-warning', text: 'Cancelado' },
    skipped: { icon: MinusCircle, tone: 'text-muted-foreground', text: 'Omitido' },
    interrupted: { icon: Ban, tone: 'text-warning', text: 'Interrumpido' },
};

export const statusText = (status: AnyStatus) => STATUS[status].text;

/** El estado de un nodo o de una ejecución. */
export function StatusIcon({ status, className }: { status: AnyStatus; className?: string }) {
    const { icon: Icon, tone, text } = STATUS[status];
    return <Icon className={cn('size-3.5 shrink-0', tone, className)} aria-label={text} />;
}
