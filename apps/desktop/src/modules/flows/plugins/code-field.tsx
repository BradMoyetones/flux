import { useState, type ReactNode } from 'react';
import { Maximize2 } from 'lucide-react';
import { Button } from '@flux/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@flux/ui/dialog';
import { Label } from '@flux/ui/label';
import { CodeEditor, escapeEditor } from '@/components/code-view';

const LANGUAGES: Record<string, string> = { python: 'Python', typescript: 'TypeScript', javascript: 'JavaScript' };

/** El código de un nodo: en el panel, en un recuadro que se estira; con «Ampliar», en una ventana grande. */
export function CodeField({
    label,
    value,
    lang,
    placeholder,
    help,
    onChange,
}: {
    label: string;
    value: string;
    /** Un nombre de `@codemirror/language-data`. */
    lang: string;
    placeholder?: string;
    help?: ReactNode;
    onChange: (value: string) => void;
}) {
    const [wide, setWide] = useState(false);
    const name = LANGUAGES[lang] ?? lang;

    return (
        <div className="space-y-1">
            <div className="flex min-h-7 items-center justify-between gap-3">
                <Label className="text-[13px] font-normal text-muted-foreground">{label}</Label>
                <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" onClick={() => setWide(true)}>
                    <Maximize2 />
                    Ampliar
                </Button>
            </div>
            <div className="h-64 min-h-32 resize-y overflow-hidden rounded-md border bg-background [--code-bg:var(--background)] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
                {/* Abierto el grande, el pequeño se quita: dos editores del mismo texto se pisarían el cursor. */}
                {!wide && (
                    <CodeEditor value={value} onChange={onChange} lang={lang} placeholder={placeholder} label={label} />
                )}
            </div>
            {help}
            <Dialog open={wide} onOpenChange={setWide}>
                <DialogContent
                    className="grid h-[85vh] grid-rows-[auto_minmax(0,1fr)] sm:max-w-5xl"
                    onEscapeKeyDown={escapeEditor}
                >
                    <DialogHeader>
                        <DialogTitle>
                            {label} · {name}
                        </DialogTitle>
                        <DialogDescription>Los cambios se guardan en el nodo mientras escribes.</DialogDescription>
                    </DialogHeader>
                    <div className="min-h-0 overflow-hidden rounded-md border bg-background [--code-bg:var(--background)]">
                        <CodeEditor
                            value={value}
                            onChange={onChange}
                            lang={lang}
                            placeholder={placeholder}
                            label={label}
                            autoFocus
                        />
                    </div>
                </DialogContent>
            </Dialog>
        </div>
    );
}
