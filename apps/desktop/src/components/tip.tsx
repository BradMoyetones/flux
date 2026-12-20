import type { ReactNode } from 'react';
import { Kbd } from '@flux/ui/kbd';
import { Tooltip, TooltipContent, TooltipTrigger } from '@flux/ui/tooltip';

export function Tip({
    text,
    keys,
    side = 'bottom',
    children,
}: {
    text: string;
    keys?: string;
    side?: 'top' | 'right' | 'bottom' | 'left';
    children: ReactNode;
}) {
    return (
        // El margen para pasar el ratón al texto taparía el botón de al lado.
        <Tooltip disableHoverableContent>
            <TooltipTrigger
                asChild
                // Al cerrar un menú el foco vuelve a su botón: solo se enseña a quien va con el teclado.
                onFocus={(e) => !e.currentTarget.matches(':focus-visible') && e.preventDefault()}
            >
                {children}
            </TooltipTrigger>
            <TooltipContent side={side} sideOffset={4}>
                {text}
                {keys && <Kbd>{keys}</Kbd>}
            </TooltipContent>
        </Tooltip>
    );
}
