import { Streamdown, type Components } from 'streamdown';
import { cn } from 'cn';

const MARKDOWN: Components = {
    p: ({ children }) => <p className="mb-2 text-pretty last:mb-0">{children}</p>,
    ul: ({ children }) => (
        <ul className="mb-2 list-disc space-y-1 pl-5 marker:text-muted-foreground last:mb-0">{children}</ul>
    ),
    ol: ({ children }) => (
        <ol className="mb-2 list-decimal space-y-1 pl-5 marker:text-muted-foreground last:mb-0">{children}</ol>
    ),
    strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
    a: ({ children, href }) => (
        <a href={href} target="_blank" rel="noopener noreferrer" className="font-medium underline underline-offset-3">
            {children}
        </a>
    ),
    code: ({ children }) => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px]">{children}</code>,
    pre: ({ children }) => (
        <pre className="mb-2 overflow-x-auto rounded-md border bg-muted/50 p-2 font-mono text-[12px] [&_code]:bg-transparent [&_code]:p-0">
            {children}
        </pre>
    ),
};

/** Un texto con formato: lo que responde el asistente y las notas del lienzo. */
export function Markdown({ text, className }: { text: string; className?: string }) {
    return (
        <div className={cn('leading-relaxed', className)}>
            <Streamdown controls={false} components={MARKDOWN}>
                {text}
            </Streamdown>
        </div>
    );
}
