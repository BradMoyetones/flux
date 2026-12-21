import { useState, type ReactNode } from 'react';
import {
    AlertTriangle,
    ArrowUpDown,
    FolderPlus,
    LayoutGrid,
    List,
    Plus,
    RefreshCw,
    Search,
    Workflow,
} from 'lucide-react';
import { Button } from '@flux/ui/button';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@flux/ui/empty';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@flux/ui/input-group';
import { ScrollArea } from '@flux/ui/scroll-area';
import { Spinner } from '@flux/ui/spinner';
import { Tabs, TabsList, TabsTrigger } from '@flux/ui/tabs';
import { ActionsMenu } from '@/components/actions';
import { SidebarLayout } from '@/components/layout/sidebar';
import { Tip } from '@/components/tip';
import { useMinute } from '@/shared/hooks/use-minute';
import { plain } from '@/shared/utils/plain';
import { useHomeStore, workspaceName, type SortMode, type ViewMode } from '../../stores/home-store';
import { FlowCard, FlowList } from '../components/flow-list';
import { removeWorkspace, WorkspaceSidebar } from '../components/workspace-sidebar';

const SORTS: Record<SortMode, string> = { recent: 'Última ejecución', name: 'Nombre' };

export function HomeView() {
    useMinute();
    const { workspaces, workflows, error, selected, query, view, sort, load, createFlow, addWorkspace } =
        useHomeStore();
    const set = useHomeStore.setState;
    const [reading, setReading] = useState(false);
    const current = workspaces.find((w) => w.path === selected);

    const text = plain(query.trim());
    const shown = workflows
        .filter((f) => (!selected || f.workspace === selected) && plain(f.name).includes(text))
        .sort((a, b) =>
            sort === 'name' ? a.name.localeCompare(b.name, 'es') : (b.lastRun ?? '').localeCompare(a.lastRun ?? '')
        );

    const reload = async () => {
        setReading(true);
        await load({ folders: true });
        setReading(false);
    };
    const retry = (
        <Button variant="outline" size="sm" disabled={reading} onClick={reload}>
            Reintentar
        </Button>
    );
    const create = (
        <Button size="sm" onClick={() => createFlow(current?.path)}>
            <Plus />
            Nuevo flujo
        </Button>
    );

    let content: ReactNode;
    if (error) {
        content = <Message problem title="No se pudieron leer tus flujos" description={error} action={retry} />;
    } else if (current?.error) {
        content = (
            <Message
                problem
                title={`No se pudo leer «${workspaceName(current.path)}»`}
                description={
                    <>
                        {current.error}
                        <br />
                        <code className="text-xs">{current.path}</code>
                    </>
                }
                action={
                    <div className="flex gap-2">
                        {retry}
                        <Button variant="destructive" size="sm" onClick={() => removeWorkspace(current)}>
                            Quitar workspace
                        </Button>
                    </div>
                }
            />
        );
    } else if (!workspaces.length) {
        content = (
            <Message
                title="Elige dónde guardar tus flujos"
                description="Un workspace es una carpeta de tu equipo. Cada flujo es un archivo dentro de ella."
                action={
                    <Button size="sm" onClick={addWorkspace}>
                        <FolderPlus />
                        Añadir workspace
                    </Button>
                }
            />
        );
    } else if (!shown.length) {
        content = text ? (
            <Message title={`Ningún flujo coincide con «${query.trim()}»`} />
        ) : (
            <Message title="Todavía no hay flujos aquí" action={create} />
        );
    } else if (view === 'list') {
        content = <FlowList flows={shown} showWorkspace={!selected} />;
    } else {
        content = (
            <ScrollArea className="h-full">
                <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] content-start gap-2 p-3">
                    {shown.map((flow) => (
                        <FlowCard key={flow.path} flow={flow} />
                    ))}
                </div>
            </ScrollArea>
        );
    }

    return (
        <SidebarLayout
            what="los workspaces"
            sidebar={<WorkspaceSidebar />}
            bar={
                <>
                    <h1 className="mr-auto truncate px-1 font-medium">
                        {selected ? workspaceName(selected) : 'Todos los flujos'}
                    </h1>
                    <InputGroup className="w-52 shrink">
                        <InputGroupAddon>
                            <Search className="size-3.5" />
                        </InputGroupAddon>
                        <InputGroupInput
                            value={query}
                            onChange={(e) => set({ query: e.target.value })}
                            placeholder="Buscar flujos"
                            aria-label="Buscar flujos"
                        />
                    </InputGroup>
                    <ActionsMenu
                        label="Ordenar"
                        actions={(Object.keys(SORTS) as SortMode[]).map((mode) => ({
                            label: SORTS[mode],
                            run: () => set({ sort: mode }),
                        }))}
                    >
                        <Button variant="ghost" size="sm" className="font-normal">
                            <ArrowUpDown />
                            {SORTS[sort]}
                        </Button>
                    </ActionsMenu>
                    <Tabs value={view} onValueChange={(next) => set({ view: next as ViewMode })}>
                        <TabsList>
                            <TabsTrigger value="list" aria-label="Lista">
                                <List />
                            </TabsTrigger>
                            <TabsTrigger value="grid" aria-label="Cuadrícula">
                                <LayoutGrid />
                            </TabsTrigger>
                        </TabsList>
                    </Tabs>
                    <Tip text="Volver a leer las carpetas">
                        <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Volver a leer las carpetas"
                            disabled={reading}
                            onClick={reload}
                        >
                            {reading ? <Spinner /> : <RefreshCw />}
                        </Button>
                    </Tip>
                    <Button size="sm" onClick={() => createFlow(current?.error ? undefined : current?.path)}>
                        <Plus />
                        Nuevo flujo
                    </Button>
                </>
            }
        >
            <div className="flex h-full flex-col">{content}</div>
        </SidebarLayout>
    );
}

function Message({
    problem,
    title,
    description,
    action,
}: {
    problem?: boolean;
    title: string;
    description?: ReactNode;
    action?: ReactNode;
}) {
    return (
        <Empty>
            <EmptyHeader>
                <EmptyMedia variant="icon">
                    {problem ? <AlertTriangle className="text-warning" /> : <Workflow />}
                </EmptyMedia>
                <EmptyTitle>{title}</EmptyTitle>
                {description && <EmptyDescription>{description}</EmptyDescription>}
            </EmptyHeader>
            {action && <EmptyContent>{action}</EmptyContent>}
        </Empty>
    );
}
