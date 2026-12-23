/** Junto al nombre de una pestaña: cuántas cosas tiene, o un punto si tiene algo puesto. */
export function TabBadge({ value }: { value: number | boolean | undefined }) {
    if (!value) return null;
    if (value === true) {
        return <span className="size-1.5 rounded-full bg-primary" role="img" aria-label="Con cambios" />;
    }
    return (
        <span className="min-w-[15px] rounded-full bg-muted px-1 text-center text-[11px] leading-[15px] tabular-nums">
            {value}
        </span>
    );
}
