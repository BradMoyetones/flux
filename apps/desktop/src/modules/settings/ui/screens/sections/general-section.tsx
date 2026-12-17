import { useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { useTheme } from 'next-themes';
import { Camera, Monitor, Moon, RotateCcw, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { cn } from 'cn';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { useColorTheme } from '@/shared/contexts/color-theme-provider';
import { useUserStore } from '@/shared/stores/user-store';
import { COLORS } from '@/shared/utils/themes';
import { SectionCard, SettingRow } from '../../components/controls';

const THEMES = [
    { value: 'light', label: 'Claro', icon: Sun },
    { value: 'dark', label: 'Oscuro', icon: Moon },
    { value: 'system', label: 'Sistema', icon: Monitor },
];

export function GeneralSection() {
    const { userName, avatarPath, setUserName, uploadAvatar, setIsFirstTime } = useUserStore();
    const { theme, setTheme } = useTheme();
    const { colorTheme, setColorTheme } = useColorTheme();
    const [name, setName] = useState(userName);

    const repeatWelcome = async () => {
        await setIsFirstTime(true);
        toast('La verás al volver a abrir Flux');
    };

    return (
        <>
            <SectionCard title="Perfil" rows>
                <SettingRow title="Foto">
                    <div className="flex items-center gap-2">
                        {avatarPath ? (
                            <img src={convertFileSrc(avatarPath)} alt="" className="size-8 rounded-full object-cover" />
                        ) : (
                            <span className="grid size-8 place-items-center rounded-full bg-accent font-medium text-accent-foreground">
                                {userName.slice(0, 1).toUpperCase() || '?'}
                            </span>
                        )}
                        <Button variant="outline" size="sm" onClick={uploadAvatar}>
                            <Camera />
                            Cambiar
                        </Button>
                    </div>
                </SettingRow>
                <SettingRow title="Nombre" description="Se guarda solo en este equipo.">
                    <Input
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        onBlur={() => name !== userName && setUserName(name.trim())}
                        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                        aria-label="Nombre"
                        className="w-48"
                    />
                </SettingRow>
            </SectionCard>

            <SectionCard title="Apariencia" rows>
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

            <SectionCard rows>
                <SettingRow
                    title="Bienvenida"
                    description="Vuelve a mostrar la guía inicial la próxima vez que abras Flux."
                >
                    <Button variant="outline" size="sm" onClick={repeatWelcome}>
                        <RotateCcw />
                        Repetir
                    </Button>
                </SettingRow>
            </SectionCard>
        </>
    );
}
