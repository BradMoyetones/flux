import { useMemo } from "react";
import {
    Sidebar,
    SidebarContent,
    SidebarGroup,
    SidebarGroupLabel,
    SidebarGroupContent,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuItem,
    SidebarMenuButton,
} from '@flux/ui/sidebar';
import { Separator } from '@flux/ui/separator';
import type { NodeSpec } from "@flux/api";
import { GripVertical } from "lucide-react";
import { nodeIcon, useNodeSpecs } from "../../plugins/specs";

function DraggableNode({ spec }: { spec: NodeSpec }) {
    const Icon = nodeIcon(spec.icon);

    const onDragStart = (event: React.DragEvent) => {
        event.dataTransfer.setData("application/flux-node-type", spec.type);
        event.dataTransfer.effectAllowed = "move";
    };

    return (
        <SidebarMenuItem>
            <SidebarMenuButton
                draggable
                onDragStart={onDragStart}
                className="cursor-grab active:cursor-grabbing"
                tooltip={spec.description}
            >
                <GripVertical className="w-3 h-3 opacity-30 shrink-0" />
                <Icon className="w-4 h-4 shrink-0" style={{ color: spec.color }} />
                <span className="truncate">{spec.label}</span>
            </SidebarMenuButton>
        </SidebarMenuItem>
    );
}

export function FlowSidebar() {
    const specs = useNodeSpecs();
    const categories = useMemo(() => [...new Map(specs.map((s) => [s.category.label, s.category])).values()], [specs]);

    return (
        <Sidebar variant="floating" className="h-[calc(100vh-44px)] top-11">
            <SidebarHeader className="px-4 py-3">
                <h3 className="text-sm font-semibold">Nodos</h3>
                <p className="text-xs text-muted-foreground">Arrastra al canvas para añadir</p>
            </SidebarHeader>
            <Separator />
            <SidebarContent>
                {categories.map((category) => {
                    const CategoryIcon = nodeIcon(category.icon);

                    return (
                        <SidebarGroup key={category.label}>
                            <SidebarGroupLabel>
                                <CategoryIcon className="w-3.5 h-3.5 mr-1.5 opacity-60" />
                                {category.label}
                            </SidebarGroupLabel>
                            <SidebarGroupContent>
                                <SidebarMenu>
                                    {specs.filter((s) => s.category.label === category.label).map((spec) => (
                                        <DraggableNode key={spec.type} spec={spec} />
                                    ))}
                                </SidebarMenu>
                            </SidebarGroupContent>
                        </SidebarGroup>
                    );
                })}
            </SidebarContent>
        </Sidebar>
    );
}