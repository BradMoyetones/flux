// Pone el tema antes del primer pintado. Misma clave y clases que next-themes (attribute="class").
try {
    const theme = localStorage.getItem('theme') || 'system';
    const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.add(dark ? 'dark' : 'light');
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
} catch {
    // Sin localStorage, next-themes lo resuelve al montar.
}
