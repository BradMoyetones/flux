/** Un servidor leído del JSON que traen casi todos los servidores MCP en su README. */
export interface PastedServer {
    name: string;
    /** La orden en una línea, con comillas donde hacen falta. Vacía si el servidor va por dirección. */
    command: string;
    url: string;
    env: { key: string; value: string }[];
}

type Entry = { command?: unknown; args?: unknown; env?: unknown; url?: unknown };

/** Como la separa Flux (`split_command`): las comillas agrupan y la barra invertida es literal. */
const quoted = (arg: string) => {
    if (arg && !/[\s"']/.test(arg)) return arg;
    return arg.includes('"') ? `'${arg}'` : `"${arg}"`;
};

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

/**
 * Entiende el formato de Claude Desktop (`{ "mcpServers": { nombre: {…} } }`), el de VS Code (`servers`),
 * un solo servidor (`{ "command", "args", "env" }`) o la entrada suelta (`"nombre": {…}`).
 * `null` si no es nada de eso.
 */
export function readServerJson(text: string): PastedServer | null {
    const trimmed = text.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('"')) return null;
    let parsed: unknown;
    for (const candidate of [trimmed, `{${trimmed.replace(/,\s*$/, '')}}`]) {
        try {
            parsed = JSON.parse(candidate);
            break;
        } catch {
            parsed = undefined;
        }
    }
    if (!parsed || typeof parsed !== 'object') return null;

    const root = parsed as Record<string, unknown>;
    const group = (root.mcpServers ?? root.servers ?? root) as Record<string, unknown>;
    const named = (Object.entries(group) as [string, Entry][]).find(
        ([, entry]) => entry && typeof entry === 'object' && (entry.command || entry.url)
    );
    const [name, entry]: [string, Entry] =
        'command' in root || 'url' in root ? ['', root as Entry] : (named ?? ['', {}]);
    if (typeof entry.command !== 'string' && typeof entry.url !== 'string') return null;

    const env =
        entry.env && typeof entry.env === 'object'
            ? Object.entries(entry.env as Record<string, unknown>).map(([key, value]) => ({
                  key,
                  value: String(value),
              }))
            : [];
    const command =
        typeof entry.command === 'string' ? [entry.command, ...strings(entry.args)].map(quoted).join(' ') : '';
    return { name, command, url: typeof entry.url === 'string' ? entry.url : '', env };
}
