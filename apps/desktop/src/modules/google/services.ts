import type { IconType } from 'react-icons';
import { SiGmail, SiGooglecalendar, SiGoogledrive, SiGooglesheets } from 'react-icons/si';
import type { GoogleService } from '@flux/api';

interface ServiceInfo {
    id: GoogleService;
    name: string;
    summary: string;
    keywords: string;
    logo: { Icon: IconType; color: string };
}

export const SERVICES: ServiceInfo[] = [
    {
        id: 'gmail',
        name: 'Gmail',
        summary: 'Envía, responde, busca y ordena correos, y descarga sus adjuntos.',
        keywords: 'google correo email mail bandeja',
        logo: { Icon: SiGmail, color: '#EA4335' },
    },
    {
        id: 'google-calendar',
        name: 'Google Calendar',
        summary: 'Crea eventos con invitados y Meet, consulta tu agenda y cancela.',
        keywords: 'google calendario agenda evento cita reunión meet',
        logo: { Icon: SiGooglecalendar, color: '#4285F4' },
    },
    {
        id: 'google-sheets',
        name: 'Google Sheets',
        summary: 'Añade, lee y actualiza filas de tus hojas de cálculo.',
        keywords: 'google hoja cálculo tabla excel planilla',
        logo: { Icon: SiGooglesheets, color: '#34A853' },
    },
    {
        id: 'google-drive',
        name: 'Google Drive',
        summary: 'Sube, busca y descarga archivos de tu unidad.',
        keywords: 'google archivos nube carpeta documentos docs',
        logo: { Icon: SiGoogledrive, color: '#FBBC04' },
    },
];
