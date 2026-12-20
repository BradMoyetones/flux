import type { CSSProperties } from 'react';
import { Position, useConnection, useNodeConnections } from '@xyflow/react';
import { cn } from 'cn';
import type { NodeSpec } from '@flux/api';
import { BaseHandle } from '@flux/ui/react-flow/base-handle';
import { LabeledHandle } from '@flux/ui/react-flow/labeled-handle';
import { ANYWHERE, handleId, HEADER_DOT, SIDES, type Side } from '../core/sides';

type Outputs = NodeSpec['outputs'];

/** A la altura de la cabecera, para que las conexiones salgan rectas aunque un nodo crezca. */
const AT_HEADER = { top: HEADER_DOT };
const PLACE: Partial<Record<Side, CSSProperties>> = { left: AT_HEADER, right: AT_HEADER };

const DOT =
    'z-10 size-2.5 border-2 border-card bg-muted-foreground dark:border-card dark:bg-muted-foreground hover:bg-primary dark:hover:bg-primary transition-[opacity,background-color] before:absolute before:-inset-2';
/** Se acierta al punto desde más lejos, pero no por fuera: ahí está el extremo de la línea. */
const REACH: Record<Side, string> = {
    top: 'before:top-0',
    right: 'before:right-0',
    bottom: 'before:bottom-0',
    left: 'before:left-0',
};
/** Sitio por el que pasa una línea, sin nada que ver ni que tocar. */
const ANCHOR = 'pointer-events-none opacity-0';

/**
 * Por dónde se une un nodo con otros. Se arrastra desde un punto y se suelta en cualquier parte del
 * nodo siguiente; soltarlo en un punto elige ese lado. Con varias salidas se empieza desde la suya.
 */
export function NodeHandles({ id, outputs }: { id: string; outputs: Outputs }) {
    // Solo cambia al empezar y al terminar de arrastrar una conexión desde otro nodo.
    const receiving = useConnection((c) => c.inProgress && c.fromNode.id !== id);
    const single = !outputs.length;
    const incoming = useNodeConnections({ id, handleType: 'target' }).map((c) => c.targetHandle);
    /** Donde ya entra una línea se agarra la línea, no el punto. Por la derecha es por donde se suele salir. */
    const startsFrom = (side: Side) => single && (side === 'right' || !incoming.includes(side));

    return (
        <>
            <BaseHandle
                id={ANYWHERE}
                type="target"
                position={Position.Left}
                isConnectableStart={false}
                className={cn(
                    'inset-0 size-full transform-none rounded-lg border-0 bg-transparent dark:bg-transparent [&.connectingto.valid]:ring-2 [&.connectingto.valid]:ring-primary',
                    !receiving && 'pointer-events-none'
                )}
            />
            {SIDES.map((side) => (
                <BaseHandle
                    key={side}
                    id={side}
                    type="source"
                    position={side as Position}
                    isConnectableStart={startsFrom(side)}
                    title={startsFrom(side) ? 'Arrastra para conectar. Un clic añade el nodo que sigue' : undefined}
                    style={PLACE[side]}
                    className={cn(
                        DOT,
                        REACH[side],
                        !receiving &&
                            (startsFrom(side) ? side !== 'right' && 'opacity-0 group-hover/node:opacity-100' : ANCHOR)
                    )}
                />
            ))}
            {outputs.map((output, index) =>
                [Position.Top, Position.Bottom].map((side) => (
                    <BaseHandle
                        key={output.id + side}
                        id={handleId(side, output.id)}
                        type="source"
                        position={side}
                        isConnectableStart={false}
                        style={{ left: `${((index + 1) / (outputs.length + 1)) * 100}%` }}
                        className={ANCHOR}
                    />
                ))
            )}
        </>
    );
}

/** Las salidas de un nodo que elige por dónde seguir, cada una con su punto. */
export function NodeOutputs({ outputs }: { outputs: Outputs }) {
    if (!outputs.length) return null;
    return (
        <div className="border-t py-1 text-xs">
            {outputs.map((output) => (
                <div key={output.id} className="relative">
                    <LabeledHandle
                        id={handleId('right', output.id)}
                        type="source"
                        position={Position.Right}
                        title={output.label}
                        className="justify-start"
                        handleClassName={cn(DOT, REACH.right)}
                    />
                    <BaseHandle
                        id={handleId('left', output.id)}
                        type="source"
                        position={Position.Left}
                        isConnectableStart={false}
                        className={ANCHOR}
                    />
                </div>
            ))}
        </div>
    );
}
