import { Bell, Info, MessageSquare, Monitor, Sparkles, User, Variable, type LucideIcon } from 'lucide-react';

export type SectionId = 'general' | 'whatsapp' | 'variables' | 'ai' | 'notifications' | 'system' | 'about';

/** Secciones de Ajustes. `keywords` son otras palabras con las que se puede buscar. */
export const SECTIONS: { id: SectionId; label: string; icon: LucideIcon; keywords: string }[] = [
    {
        id: 'general',
        label: 'General',
        icon: User,
        keywords: 'perfil nombre foto tema claro oscuro color acento apariencia bienvenida',
    },
    { id: 'whatsapp', label: 'WhatsApp', icon: MessageSquare, keywords: 'cuenta sesión qr teléfono vincular' },
    {
        id: 'variables',
        label: 'Variables',
        icon: Variable,
        keywords: 'secreto contraseña clave token credencial llavero',
    },
    {
        id: 'ai',
        label: 'IA',
        icon: Sparkles,
        keywords: 'asistente inteligencia artificial modelo key api anthropic claude openrouter gemini ollama lm studio',
    },
    { id: 'notifications', label: 'Notificaciones', icon: Bell, keywords: 'alerta aviso sonido silencio escritorio' },
    {
        id: 'system',
        label: 'Sistema',
        icon: Monitor,
        keywords: 'segundo plano arranque inicio zona horaria restablecer',
    },
    { id: 'about', label: 'Acerca de', icon: Info, keywords: 'versión actualizar repositorio documentación novedades' },
];
