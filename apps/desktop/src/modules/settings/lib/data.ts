import { Bell, Info, Keyboard, Monitor, Palette, Plug, Sparkles, User, Variable, type LucideIcon } from 'lucide-react';

export type SectionId =
    'profile' | 'appearance' | 'notifications' | 'connections' | 'ai' | 'variables' | 'shortcuts' | 'system' | 'about';

interface Section {
    id: SectionId;
    label: string;
    icon: LucideIcon;
    /** Otras palabras con las que se puede buscar. */
    keywords: string;
}

export const GROUPS: { title: string; sections: Section[] }[] = [
    {
        title: 'Personal',
        sections: [
            { id: 'profile', label: 'Perfil', icon: User, keywords: 'general nombre foto bienvenida guía' },
            { id: 'appearance', label: 'Apariencia', icon: Palette, keywords: 'tema claro oscuro color acento' },
            {
                id: 'notifications',
                label: 'Notificaciones',
                icon: Bell,
                keywords: 'alerta aviso sonido silencio escritorio',
            },
        ],
    },
    {
        title: 'Para tus flujos',
        sections: [
            {
                id: 'connections',
                label: 'Conexiones',
                icon: Plug,
                keywords: 'conectores servicios cuentas integraciones',
            },
            {
                id: 'ai',
                label: 'IA',
                icon: Sparkles,
                keywords:
                    'asistente inteligencia artificial modelo clave key api anthropic claude openrouter gemini ollama lm studio',
            },
            {
                id: 'variables',
                label: 'Variables',
                icon: Variable,
                keywords: 'secreto contraseña clave token credencial llavero',
            },
        ],
    },
    {
        title: 'Aplicación',
        sections: [
            {
                id: 'shortcuts',
                label: 'Atajos',
                icon: Keyboard,
                keywords: 'teclado teclas combinaciones comandos accesos rápidos ctrl',
            },
            {
                id: 'system',
                label: 'Sistema',
                icon: Monitor,
                keywords: 'segundo plano arranque inicio zona horaria restablecer',
            },
            {
                id: 'about',
                label: 'Acerca de',
                icon: Info,
                keywords: 'versión actualizar repositorio documentación novedades',
            },
        ],
    },
];
