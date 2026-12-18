"use client";
// The big button: the installer for the visitor's system. Rendered on the server as a link to the list below; once the
// system is known it becomes the direct download. On a Mac whose chip the browser hides, both are offered.
import { ArrowDown, Download } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { OS_NAMES, megabytes, type Arch, type Installer, type OS } from "./assets.ts";
import { detect } from "./detect";

/** `children`: other buttons, beside the download one */
export function DownloadButton({ installers, className, children }: { installers: Installer[]; className?: string; children?: ReactNode }) {
  const [system, setSystem] = useState<{ os: OS | null; arch: Arch | null }>();
  useEffect(() => {
    void detect().then(setSystem);
  }, []);
  const big = cn(buttonVariants({ size: "lg" }), "h-12 px-6 text-base");

  const mine = system?.os ? installers.filter((i) => i.os === system.os && i.primary && (!system.arch || i.arch === system.arch)) : [];
  if (!mine.length)
    return (
      <div className={cn("flex flex-wrap justify-center gap-3", className)}>
        <a href="/download#installers" className={big}>
          Download Flux <ArrowDown aria-hidden />
        </a>
        {children}
      </div>
    );
  return (
    <div className={cn("flex flex-col items-center gap-3", className)}>
      <div className="flex flex-wrap justify-center gap-3">
        {mine.map((i) => (
          <a key={i.name} href={i.url} className={big}>
            <Download aria-hidden /> Download for {OS_NAMES[i.os]}{mine.length > 1 && ` · ${i.label}`}
          </a>
        ))}
        {children}
      </div>
      <p className="font-mono text-xs text-muted-foreground">
        {mine.length > 1 ? "Not sure? Apple menu → About This Mac → Chip" : `${mine[0]!.label} · .${mine[0]!.format} · ${megabytes(mine[0]!.size)}`}
      </p>
    </div>
  );
}
