import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { toast } from 'sonner';
import { api, type NodeRoundRecord } from '@flux/api';
import { Button } from '@flux/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { StatusIcon } from '@/components/status';
import { errorMessage } from '@/shared/utils/error-message';

/** Como `KEPT` en `core/rounds.rs`. */
const KEPT = 100;

/** Dentro de otra repetición, «3 · 1» es la primera vuelta de la tercera. */
const nameOf = ({ round }: NodeRoundRecord) => round.map((i) => i + 1).join(' · ');

/** Las vueltas guardadas de un nodo en esa ejecución. Vacío si no se repite. */
export function useRounds(runId: string | null, nodeId: string): NodeRoundRecord[] {
    const [rounds, setRounds] = useState<NodeRoundRecord[]>([]);
    useEffect(() => {
        if (!runId) return;
        let current = true;
        api.runs.rounds(runId, nodeId).then(
            (next) => current && setRounds(next),
            (error) => toast.error('No se pudieron leer las vueltas', { description: errorMessage(error) })
        );
        return () => {
            current = false;
            setRounds([]);
        };
    }, [runId, nodeId]);
    return rounds;
}

/** Elegir qué vuelta se mira. */
export function RoundPicker({
    rounds,
    picked,
    onPick,
}: {
    rounds: NodeRoundRecord[];
    picked: number;
    onPick: (index: number) => void;
}) {
    const failed = rounds.filter((r) => r.status === 'error').length;
    return (
        <div className="flex h-8 shrink-0 items-center gap-1 border-b px-2 text-xs">
            <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Vuelta anterior"
                disabled={picked === 0}
                onClick={() => onPick(picked - 1)}
            >
                <ChevronLeft />
            </Button>
            <Select value={String(picked)} onValueChange={(value) => onPick(Number(value))}>
                <SelectTrigger size="sm" aria-label="Vuelta" className="data-[size=sm]:h-6 text-xs tabular-nums">
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    {rounds.map((round, i) => (
                        <SelectItem key={i} value={String(i)} className="text-xs tabular-nums">
                            <StatusIcon status={round.status} />
                            Vuelta {nameOf(round)}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
            <Button
                variant="ghost"
                size="icon-xs"
                aria-label="Vuelta siguiente"
                disabled={picked === rounds.length - 1}
                onClick={() => onPick(picked + 1)}
            >
                <ChevronRight />
            </Button>
            <span className="truncate text-muted-foreground">
                {failed > 0 && (
                    <span className="text-destructive">{failed === 1 ? '1 falló. ' : `${failed} fallaron. `}</span>
                )}
                {rounds.length >= KEPT && `Se guardan las ${KEPT} primeras y las que fallan.`}
            </span>
        </div>
    );
}
