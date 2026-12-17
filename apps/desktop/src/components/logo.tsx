import { cn } from 'cn';

/** La F del icono en un solo color: toma el del tema. */
export function Logo({ className }: { className?: string }) {
    return (
        <svg
            viewBox="194 196 640 640"
            fill="none"
            stroke="currentColor"
            aria-hidden
            className={cn('size-8 shrink-0 text-primary', className)}
        >
            <path d="M352 690Q352 536 506 536H544M352 690V424Q352 290 486 290H624" strokeWidth="100" />
            <g strokeWidth="48">
                <circle cx="352" cy="742" r="60" />
                <circle cx="676" cy="290" r="60" />
                <circle cx="596" cy="536" r="60" />
            </g>
        </svg>
    );
}
