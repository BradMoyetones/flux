import { useState } from 'react';
import { cn } from 'cn';
import { Input } from '@flux/ui/input';

/** Texto que se edita en su sitio: clic, escribir y Enter. */
export function InlineEdit({
    value,
    label,
    onChange,
    editing = false,
    onDone,
    className,
}: {
    value: string;
    label: string;
    onChange: (value: string) => void;
    /** Aparece ya escribiéndose. */
    editing?: boolean;
    /** Se aceptó o se canceló. */
    onDone?: () => void;
    className?: string;
}) {
    const [text, setText] = useState(editing ? value : null);
    const finish = (accept: boolean) => {
        const next = text?.trim();
        if (accept && next && next !== value) onChange(next);
        setText(null);
        onDone?.();
    };

    if (text === null) {
        return (
            <button
                type="button"
                title={label}
                aria-label={`${label}: ${value}`}
                onClick={() => setText(value)}
                className={cn(
                    'min-w-0 truncate rounded-sm px-1 py-0.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50',
                    className
                )}
            >
                {value}
            </button>
        );
    }
    return (
        <Input
            autoFocus
            aria-label={label}
            value={text}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setText(e.target.value)}
            onBlur={() => finish(true)}
            onKeyDown={(e) => {
                if (e.key === 'Enter') finish(true);
                if (e.key === 'Escape') finish(false);
            }}
            className={cn('h-6 w-44 px-1', className)}
        />
    );
}
