import { useTheme } from 'next-themes';
import { Monitor, Moon, Sun } from 'lucide-react';
import { cn } from 'cn';
import { Tabs, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { useColorTheme } from '@/shared/contexts/color-theme-provider';
import { COLORS } from '@/shared/utils/themes';
import { SectionCard, SettingRow } from '../../components/controls';

export const THEMES = [
    { value: 'light', label: 'Claro', icon: Sun },
    { value: 'dark', label: 'Oscuro', icon: Moon },
    { value: 'system', label: 'Sistema', icon: Monitor },
];

export function AppearanceSection() {
    const { theme, setTheme } = useTheme();
    const { colorTheme, setColorTheme } = useColorTheme();

    return (
        <SectionCard rows>
            <SettingRow title="Tema">
                <Tabs value={theme} onValueChange={setTheme}>
                    <TabsList>
                        {THEMES.map(({ value, label, icon: Icon }) => (
                            <TabsTrigger key={value} value={value} className="px-2">
                                <Icon />
                                {label}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </Tabs>
            </SettingRow>
            <SettingRow title="Color de acento">
                <div className="flex gap-1" role="radiogroup" aria-label="Color de acento">
                    {COLORS.map((color) => (
                        <button
                            key={color.value}
                            type="button"
                            role="radio"
                            aria-checked={colorTheme === color.value}
                            aria-label={color.label}
                            title={color.label}
                            onClick={() => setColorTheme(color.value)}
                            className={cn(
                                'grid size-7 place-items-center rounded-full border-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
                                colorTheme === color.value ? 'border-foreground' : 'border-transparent'
                            )}
                        >
                            <span className="size-4.5 rounded-full" style={{ background: color.swatch }} />
                        </button>
                    ))}
                </div>
            </SettingRow>
        </SectionCard>
    );
}
