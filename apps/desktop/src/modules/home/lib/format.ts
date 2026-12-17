export function workspaceName(path: string): string {
    return path.split(/[/\\]/).pop() || path;
}
