// The installers of one version, by system: name, what it is, size and the link. Used by /download and every release.
import { Download } from "lucide-react";
import { megabytes, OS_NAMES, bySystem, type Installer, type OS } from "./assets.ts";
import { releaseUrl } from "./github";
import { OsIcon } from "./os-icon";

export function InstallerList({ version, installers }: { version: string; installers: Installer[] | undefined }) {
  if (!installers?.length)
    return (
      <p className="rounded-2xl border border-border p-5 text-[15px] leading-relaxed text-muted-foreground">
        The installers for this version are not available here right now.{" "}
        <a href={releaseUrl(version)} className="font-medium text-foreground underline underline-offset-3">See its page on GitHub</a>.
      </p>
    );
  const systems = bySystem(installers);
  return (
    <div className="grid gap-3 md:grid-cols-3">
      {(Object.keys(systems) as OS[]).filter((os) => systems[os].length).map((os) => (
        <section key={os} aria-labelledby={`os-${os}`} className="rounded-2xl border border-border p-4">
          <h3 id={`os-${os}`} className="flex items-center gap-2 px-1 text-[15px] font-semibold">
            <OsIcon os={os} className="size-4" /> {OS_NAMES[os]}
          </h3>
          <ul className="mt-3 grid gap-1">
            {systems[os].map((i) => (
              <li key={i.name}>
                <a href={i.url} className="group flex items-center gap-3 rounded-xl px-2 py-2 transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{i.label}</span>
                    <span className="block font-mono text-xs text-muted-foreground">.{i.format} · {megabytes(i.size)}</span>
                  </span>
                  <Download className="size-4 text-muted-foreground transition-colors group-hover:text-foreground" aria-label={`Download ${i.name}`} />
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
