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
        <Tooltip delayDuration={400}>
            <TooltipTrigger asChild>{children}</TooltipTrigger>
            <TooltipContent side={side} sideOffset={4}>
                {text}
                {keys && <Kbd>{keys}</Kbd>}
            </TooltipContent>
        </Tooltip>
    );
}
