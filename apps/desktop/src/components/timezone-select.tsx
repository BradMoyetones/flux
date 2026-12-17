import { cn } from 'cn';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@flux/ui/select';
import { useTimezones } from '@/shared/hooks/use-timezones';

export function TimezoneSelect({
    value,
    onChange,
    className,
}: {
    value: string;
    onChange: (timezone: string) => void;
    className?: string;
}) {
    const timezones = useTimezones();
    return (
        <Select value={value} onValueChange={onChange}>
            <SelectTrigger className={cn('w-full', className)} aria-label="Zona horaria">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                {(timezones.length ? timezones : [value]).map((timezone) => (
                    <SelectItem key={timezone} value={timezone}>
                        {timezone}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    );
}
