import { Bell, FolderTree, Info, LucideIcon, MessageCircle, Monitor, Palette, User, Variable } from "lucide-react"

export type SectionId =
    | "general"
    | "appearance"
    | "workspaces"
    | "whatsapp"
    | "variables"
    | "notifications"
    | "system"
    | "about"

export const NAV: {
    id: SectionId
    label: string
    icon: LucideIcon
    group: string
    keywords: string[]
}[] = [
        { id: "general", label: "General", icon: User, group: "Cuenta", keywords: ["perfil", "nombre", "avatar", "bienvenida", "onboarding", "foto"] },
        { id: "appearance", label: "Apariencia", icon: Palette, group: "Cuenta", keywords: ["tema", "claro", "oscuro", "color", "acento", "densidad", "fuente"] },
        { id: "workspaces", label: "Workspaces", icon: FolderTree, group: "Automatización", keywords: ["flujo", "workflow", "cron", "nodos", "eliminar", "programado"] },
        { id: "whatsapp", label: "WhatsApp", icon: MessageCircle, group: "Automatización", keywords: ["whatsapp", "cuenta", "sesion", "qr", "telefono", "vincular"] },
        { id: "variables", label: "Variables", icon: Variable, group: "Automatización", keywords: ["secreto", "contraseña", "clave", "token", "credencial", "llavero", "global"] },
        { id: "notifications", label: "Notificaciones", icon: Bell, group: "Preferencias", keywords: ["notificacion", "alerta", "sonido", "escritorio"] },
        { id: "system", label: "Sistema", icon: Monitor, group: "Preferencias", keywords: ["sistema", "segundo plano", "notificacion", "alerta", "sonido", "escritorio"] },
        { id: "about", label: "Acerca de", icon: Info, group: "Preferencias", keywords: ["version", "build", "actualizar", "tauri"] },
    ]


export const SECTION_TITLES: Record<SectionId, { title: string; subtitle: string }> = {
    general: { title: "General", subtitle: "Tu perfil y la bienvenida de la app." },
    appearance: { title: "Apariencia", subtitle: "Tema, color de acento y densidad de la interfaz." },
    workspaces: { title: "Workspaces", subtitle: "Configura cada workspace y sus flujos." },
    whatsapp: { title: "WhatsApp", subtitle: "Vincula los teléfonos que usan tus flujos." },
    variables: { title: "Variables", subtitle: "Valores y contraseñas que comparten tus flujos." },
    notifications: { title: "Notificaciones", subtitle: "Controla qué eventos te avisan." },
    system: { title: "Sistema", subtitle: "Configuración del sistema." },
    about: { title: "Acerca de", subtitle: "Información de versión y recursos." },
}