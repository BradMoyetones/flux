import { SiAnthropic, SiClaude, SiGooglegemini, SiLmstudio, SiOllama, SiOpenrouter } from 'react-icons/si';
import type { IconType } from 'react-icons';
import { cn } from 'cn';
import type { AiProvider } from '@flux/api';

// Los logos solo identifican a quién pertenece cada key: no sugieren ningún respaldo.
const LOGOS: Record<AiProvider, { Icon: IconType; color?: string }[]> = {
    anthropic: [{ Icon: SiAnthropic }],
    openrouter: [{ Icon: SiOpenrouter }],
    gemini: [{ Icon: SiGooglegemini, color: '#8E75B2' }],
    local: [{ Icon: SiOllama }, { Icon: SiLmstudio }],
    claudeCode: [{ Icon: SiClaude, color: '#D97757' }],
};

export function ProviderLogo({ provider, className }: { provider: AiProvider; className?: string }) {
    return (
        <span className="flex shrink-0 gap-1" aria-hidden>
            {LOGOS[provider].map(({ Icon, color }, i) => (
                <Icon key={i} className={cn('size-4', className)} style={{ color }} />
            ))}
        </span>
    );
}
