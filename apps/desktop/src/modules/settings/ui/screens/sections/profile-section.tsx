import { useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { Camera, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@flux/ui/button';
import { Input } from '@flux/ui/input';
import { useUserStore } from '@/shared/stores/user-store';
import { SectionCard, SettingRow } from '../../components/controls';

export function ProfileSection() {
    const { userName, avatarPath, setUserName, uploadAvatar, setIsFirstTime } = useUserStore();
    const [name, setName] = useState(userName);

    const repeatWelcome = async () => {
        await setIsFirstTime(true);
        toast('La verás al volver a abrir Flux');
    };

    return (
        <>
            <SectionCard rows>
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
