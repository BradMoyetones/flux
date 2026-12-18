// What Flux does, as a grid of cards, each with a small figure of the real thing. Every claim comes from the release notes.
import { Braces, Clock, GitBranch, Globe, Hourglass, KeyRound, MessageCircle, PenLine, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { GlowGroup } from "@/features/shell/glow";
import { card, section, SectionTitle } from "@/features/shell/section";

function Card({ title, children, figure, className = "" }: { title: string; children: ReactNode; figure: ReactNode; className?: string }) {
  return (
    <article className={`${card} rise flex flex-col ${className}`}>
      <div aria-hidden className="mb-8 flex min-h-32 flex-1 items-center">{figure}</div>
      <h3 className="text-xl font-bold tracking-[-0.03em]">{title}</h3>
      <p className="mt-2 max-w-md leading-relaxed text-pretty text-muted-foreground">{children}</p>
    </article>
  );
}

const chip = "inline-flex items-center gap-2 rounded-xl bg-muted px-3 py-2 text-sm font-medium";
const mono = "font-mono text-xs text-muted-foreground";
const NODES: [LucideIcon, string][] = [[Globe, "HTTP request"], [Braces, "Extract"], [GitBranch, "If / else"], [PenLine, "Assign data"], [Hourglass, "Wait"], [MessageCircle, "WhatsApp"]];

export function Features() {
  return (
    <section id="features" className={section}>
      <SectionTitle eyebrow="What it does" title="Everything a workflow needs, nothing in the cloud.">
        Build an automation from nodes, run it once or on a schedule, and see what happened at every step.
      </SectionTitle>
      <GlowGroup className="mx-auto mt-14 grid max-w-6xl gap-4 md:grid-cols-6">
        <Card
          className="md:col-span-4"
          title="Nodes that do the work"
          figure={
            <div className="flex flex-wrap gap-2">
              {NODES.map(([Icon, name]) => (
                <span key={name} className={chip}><Icon className="size-4 text-brand" /> {name}</span>
              ))}
            </div>
          }
        >
          Call an API, take a value out of the answer, decide, wait and send a message. Any node can retry, or let the workflow carry on when it fails.
        </Card>
        <Card
          className="md:col-span-2"
          title="Runs on its own"
          figure={
            <div className="w-full space-y-3">
              <div className="flex items-center justify-between rounded-xl bg-muted px-3 py-2.5">
                <span className="flex items-center gap-2 text-sm font-medium"><Clock className="size-4 text-brand" /> Every day at 9:00</span>
                <span className="flex h-5 w-9 items-center rounded-full bg-brand p-0.5"><span className="ms-auto size-4 rounded-full bg-white" /></span>
              </div>
              <p className={mono}>next run · tomorrow 09:00 · America/Bogota</p>
            </div>
          }
        >
          Schedule a workflow with a start, an end and a run limit, in your time zone. The Active switch pauses it without losing the schedule.
        </Card>
        <Card
          className="md:col-span-2"
          title="WhatsApp, built in"
          figure={
            <ul className="w-full space-y-2 text-sm">
              {[["Sales", "Connected", "bg-green-600"], ["Support", "Reconnecting", "bg-amber-500"], ["Personal", "Logged out", "bg-foreground/25"]].map(([name, state, dot]) => (
                <li key={name} className="flex items-center justify-between rounded-xl bg-muted px-3 py-2">
                  <span className="font-medium">{name}</span>
                  <span className="flex items-center gap-2 text-muted-foreground"><span className={`size-2 rounded-full ${dot}`} />{state}</span>
                </li>
              ))}
            </ul>
          }
        >
          Several accounts at once, each with its status and the reason when it drops. Before sending, Flux waits for the connection and checks the number has WhatsApp.
        </Card>
        <Card
          className="md:col-span-4"
          title="Every run, explained"
          figure={
            <div className="w-full overflow-hidden rounded-xl bg-muted font-mono text-xs">
              {[["09:00:00", "Schedule", "0 ms", "ok"], ["09:00:00", "HTTP request", "212 ms", "ok"], ["09:00:01", "Extract", "1 ms", "ok"], ["09:00:01", "If / else", "0 ms", "true"], ["09:00:02", "WhatsApp", "840 ms", "sent"]].map(([at, node, took, out]) => (
                <div key={node} className="grid grid-cols-[5.5rem_1fr_4.5rem_3rem] gap-2 border-b border-border px-3 py-2 last:border-0">
                  <span className="text-muted-foreground">{at}</span>
                  <span className="text-foreground">{node}</span>
                  <span className="text-end text-muted-foreground">{took}</span>
                  <span className="text-end text-green-600">{out}</span>
                </div>
              ))}
            </div>
          }
        >
          Every run is kept on your computer with each step, its duration and its output. Test a single node with the data the previous ones left, and follow the console live.
        </Card>
        <Card
          className="md:col-span-3"
          title="Secrets stay secret"
          figure={
            <div className="w-full space-y-2 font-mono text-sm">
              <div className="flex items-center justify-between rounded-xl bg-muted px-3 py-2.5"><span>API_URL</span><span className="text-muted-foreground">https://example.com</span></div>
              <div className="flex items-center justify-between rounded-xl bg-muted px-3 py-2.5"><span className="flex items-center gap-2"><KeyRound className="size-4 text-brand" /> API_KEY</span><span className="text-muted-foreground">••••••••••</span></div>
            </div>
          }
        >
          Mark a variable as secret and its value goes to your system keychain, masked in the history and the console. Use it in any field.
        </Card>
        <Card
          className="md:col-span-3"
          title="Paste a cURL, get a node"
          figure={
            <div className="w-full space-y-2">
              <pre className="overflow-x-auto rounded-xl bg-muted px-3 py-2.5 font-mono text-xs leading-relaxed"><span className="text-brand">curl</span> https://example.com/api/visits \{"\n"}  -H &quot;Accept: application/json&quot;</pre>
              <p className={`${mono} flex items-center gap-2`}><Globe className="size-3.5" /> → HTTP request · GET /api/visits</p>
            </div>
          }
        >
          The HTTP node keeps the session between requests, sends files, and can be created by pasting a cURL command.
        </Card>
      </GlowGroup>
    </section>
  );
}
