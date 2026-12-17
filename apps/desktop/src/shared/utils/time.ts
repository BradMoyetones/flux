const MINUTE = 60_000;

/** «hace 8 min». */
export function ago(iso: string): string {
    const minutes = Math.round((Date.now() - Date.parse(iso)) / MINUTE);
    if (minutes < 1) return 'ahora';
    if (minutes < 60) return `hace ${minutes} min`;
    if (minutes < 1440) return `hace ${Math.round(minutes / 60)} h`;
    return `hace ${Math.round(minutes / 1440)} d`;
}

export const clock = (iso: string) => new Date(iso).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });

/** Una hora que todavía no llega: «15:30», «mañana 08:00», «lun, 21 dic 08:00». */
export function soon(iso: string): string {
    const date = new Date(iso);
    const tomorrow = new Date();
    if (date.toDateString() === tomorrow.toDateString()) return clock(iso);
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (date.toDateString() === tomorrow.toDateString()) return `mañana ${clock(iso)}`;
    return `${date.toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' })} ${clock(iso)}`;
}

/** «412 ms», «1,9 s». */
export const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1).replace('.', ',')} s`);

export const between = (start: string | null, end: string | null) =>
    start && end ? Date.parse(end) - Date.parse(start) : undefined;
