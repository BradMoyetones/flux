/** "November 28, 2026" from YYYY-MM-DD */
export const longDate = (iso: string) => new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "UTC" }).format(new Date(iso));
