// FIG. 02, the anatomy of a run: the 09:00 workflow of the hero, executed by the scroll. The stage stays put; a packet of
// data goes down the wires, each node lights up as it runs, and the inspector shows what it left. Every claim comes
// from the release notes. All motion is scroll-driven CSS (home.css, the --run timeline): without it, or with reduced
// motion, the steps are a list and the figure shows the finished run.
import { Braces, Check, CheckCheck, Clock, GitBranch, Globe, Hourglass, KeyRound, MessageCircle, type LucideIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

const STEPS = [
  {
    title: "Runs on its own",
    text: "Schedule a workflow with a start, an end and a run limit, in your time zone. The Active switch pauses it without losing the schedule.",
  },
  {
    title: "Paste a cURL, get a node",
    text: "The HTTP node keeps the session between requests, sends files, and can be created by pasting a cURL command. Secrets go to your system keychain, masked in the history and the console.",
  },
  {
    title: "Nodes that do the work",
    text: "Call an API, take a value out of the answer, decide, wait and send a message. Any node can retry, or let the workflow carry on when it fails.",
  },
  {
    title: "WhatsApp, built in",
    text: "Several accounts at once, each with its status and the reason when it drops. Before sending, Flux waits for the connection and checks the number has WhatsApp.",
  },
  {
    title: "Every run, explained",
    text: "Every run is kept on your computer with each step, its duration and its output. Test a single node with the data the previous ones left, and follow the console live.",
  },
];

/** The graph, in px of its 300 × 420 box. `a`–`b`: the stretch of the scroll (%) in which the node runs */
const NODES: { id: string; title: string; detail: string; icon: LucideIcon; x: number; y: number; w: number; a: number; b: number }[] = [
  { id: "schedule", title: "Schedule", detail: "Every day at 9:00", icon: Clock, x: 150, y: 36, w: 210, a: 2, b: 16 },
  { id: "http", title: "HTTP request", detail: "GET /api/visits", icon: Globe, x: 150, y: 120, w: 210, a: 20, b: 39 },
  { id: "extract", title: "Extract", detail: "body.visits", icon: Braces, x: 150, y: 204, w: 210, a: 41, b: 49 },
  { id: "branch", title: "If / else", detail: "visits > 100", icon: GitBranch, x: 150, y: 288, w: 210, a: 51, b: 59 },
  { id: "whatsapp", title: "WhatsApp", detail: "Sales", icon: MessageCircle, x: 72, y: 384, w: 140, a: 64, b: 79 },
];
const WAIT = { title: "Wait", detail: "1 hour", icon: Hourglass, x: 228, y: 384, w: 140 };

/** Wires, and the stretch in which the packet lights each one */
const WIRES: { d: string; a: number; b: number }[] = [
  { d: "M150 60V96", a: 15, b: 21 },
  { d: "M150 144V180", a: 39, b: 42 },
  { d: "M150 228V264", a: 49, b: 52 },
  { d: "M150 312V330Q150 336 144 336H78Q72 336 72 342V360", a: 59, b: 65 },
];
const SKIPPED = "M150 330Q150 336 156 336H222Q228 336 228 342V360";

const range = (a: number, b: number) => ({ "--a": `${a}%`, "--b": `${b}%` }) as CSSProperties;
/** Each step enters and leaves over its fifth of the scroll; the first starts shown and the last stays */
const stepRange = (i: number) => ({ "--in-a": `${20 * i}%`, "--in-b": `${20 * i + 4}%`, "--out-a": `${20 * i + 15}%`, "--out-b": `${20 * i + 19}%` }) as CSSProperties;
const two = (n: number) => String(n).padStart(2, "0");

export function Run() {
  return (
    <section id="features" className="run scroll-mt-24">
      <div className="run-stage px-4 sm:px-6">
        <div className="run-grid mx-auto w-full max-w-6xl">
          <div className="min-w-0">
            <p className="font-mono text-sm text-muted-foreground">FIG. 02 · Anatomy of a run</p>
            <h2 className="run-title mt-3 max-w-lg text-[clamp(30px,4.4vw,48px)] leading-[1.02] font-bold tracking-[-0.045em] text-balance">
              Everything a workflow needs, nothing in the cloud.
            </h2>
            <ol className="run-steps mt-5 lg:mt-12">
              {STEPS.map((s, i) => (
                <li key={s.title} className="run-step" data-i={i} style={stepRange(i)}>
                  <p className="font-mono text-xs text-muted-foreground">
                    <span className="text-brand">{two(i + 1)}</span> / {two(STEPS.length)}
                  </p>
                  <h3 className="mt-2 text-2xl font-bold tracking-[-0.03em]">{s.title}</h3>
                  <p className="mt-2 max-w-md leading-relaxed text-pretty text-muted-foreground">{s.text}</p>
                </li>
              ))}
            </ol>
            <div aria-hidden className="run-progress mt-8 hidden h-px w-full max-w-md bg-border">
              <span className="block h-full origin-left bg-brand" />
            </div>
          </div>
          <Window />
        </div>
      </div>
    </section>
  );
}

function Window() {
  return (
    <div aria-hidden className="run-window min-w-0 overflow-hidden rounded-[22px] bg-card ring-1 ring-black/6 dark:ring-white/10">
      <div className="flex h-10 items-center gap-1.5 border-b border-border px-4">
        {[0, 1, 2].map((i) => <span key={i} className="size-2.5 rounded-full bg-foreground/12" />)}
        <span className="ms-3 font-mono text-xs text-muted-foreground">Daily visits</span>
        <span className="ms-auto font-mono text-[11px] text-muted-foreground">run #128</span>
      </div>
      <div className="run-body">
        {/* In narrow screens the graph is a row of icons */}
        <div className="flex items-center justify-between gap-1 border-b border-border px-4 py-3 lg:hidden">
          {NODES.map((n, i) => (
            <span key={n.id} className="flex items-center gap-1">
              {i > 0 && <span className="h-px w-3 bg-border sm:w-6" />}
              <span className="run-node run-node-sm" style={range(n.a, n.b)}>
                <span className="run-icon"><n.icon className="size-3.5" /></span>
              </span>
            </span>
          ))}
        </div>
        <Graph />
        <div className="run-panels min-w-0 p-5">
          {PANELS.map((p, i) => (
            <div key={i} className="run-panel" data-i={i} style={stepRange(i)}>
              {p}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Graph() {
  return (
    <div className="run-graph relative hidden border-e border-border lg:block">
      <div className="absolute top-6 left-1/2 h-[420px] w-[300px] -translate-x-1/2">
        <svg viewBox="0 0 300 420" className="absolute inset-0 size-full overflow-visible" fill="none" strokeWidth={1.5} strokeLinecap="round">
          {WIRES.map((w) => <path key={w.d} d={w.d} className="stroke-foreground/15" />)}
          <path d={SKIPPED} className="stroke-foreground/15" strokeDasharray="3 4" />
          {WIRES.map((w) => <path key={w.d} d={w.d} pathLength={1} className="run-wire stroke-brand" strokeWidth={2} style={range(w.a, w.b)} />)}
          <text x={92} y={329} className="fill-muted-foreground font-mono text-[10px]">true</text>
          <text x={180} y={329} className="fill-muted-foreground font-mono text-[10px]">false</text>
        </svg>
        <span className="run-dot" />
        {NODES.map((n) => <Node key={n.id} {...n} style={range(n.a, n.b)} />)}
        <Node {...WAIT} className="run-wait" />
      </div>
    </div>
  );
}

function Node({ title, detail, icon: Icon, x, y, w, style, className = "" }: { title: string; detail: string; icon: LucideIcon; x: number; y: number; w: number; style?: CSSProperties; className?: string }) {
  return (
    <div className={`run-node absolute ${className}`} style={{ left: x - w / 2, top: y - 24, width: w, ...style }}>
      <span className="run-icon"><Icon className="size-3.5" /></span>
      <span className="min-w-0">
        <span className="block truncate text-[13px] leading-tight font-semibold">{title}</span>
        <span className="block truncate font-mono text-[10.5px] leading-tight text-muted-foreground">{detail}</span>
      </span>
      <span className="run-status" />
    </div>
  );
}

/** A piece of a panel that appears at its moment of the scroll */
function At({ a, b, className = "", children }: { a: number; b: number; className?: string; children: ReactNode }) {
  return <div className={`run-at ${className}`} style={range(a, b)}>{children}</div>;
}

function Head({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <p className="mb-4 flex items-center gap-2 font-mono text-[11px] tracking-wide text-muted-foreground uppercase">
      <Icon className="size-3.5 text-brand" /> {children}
    </p>
  );
}

const row = "flex items-center justify-between gap-3 rounded-xl bg-muted px-3 py-2.5 text-sm";
const code = "overflow-x-auto rounded-xl bg-muted px-3.5 py-3 font-mono text-[12px] leading-relaxed";
const LOG = [["Schedule", "0 ms", "ok"], ["HTTP request", "212 ms", "ok"], ["Extract", "1 ms", "ok"], ["If / else", "0 ms", "true"], ["WhatsApp", "840 ms", "sent"], ["Wait", "", "skipped"]];

const PANELS: ReactNode[] = [
  <>
    <Head icon={Clock}>Schedule · fired</Head>
    <p className="font-mono text-[clamp(34px,5vw,56px)] leading-none font-medium tracking-tight tabular-nums">09:00:00</p>
    <div className="mt-5 space-y-2">
      <div className={row}><span className="text-muted-foreground">Every day at</span><span className="font-medium">9:00</span></div>
      <div className={row}><span className="text-muted-foreground">Time zone</span><span className="font-medium">America/Bogota</span></div>
      <div className={row}>
        <span className="text-muted-foreground">Active</span>
        <span className="flex h-5 w-9 items-center rounded-full bg-brand p-0.5"><span className="ms-auto size-4 rounded-full bg-white" /></span>
      </div>
    </div>
    <p className="mt-4 font-mono text-xs text-muted-foreground">next run · tomorrow 09:00</p>
  </>,
  <>
    <Head icon={Globe}>HTTP request</Head>
    <pre className={code}>
      <span className="text-brand">curl</span> https://example.com/api/visits \{"\n"}  -H &quot;Authorization: Bearer $API_KEY&quot;
    </pre>
    <At a={24} b={28} className="my-3 text-center font-mono text-xs text-muted-foreground">↓ pasted, it becomes a node</At>
    <At a={26} b={30} className="space-y-2">
      <div className={row}><span className="font-mono text-xs text-muted-foreground">GET</span><span className="truncate font-mono text-xs">/api/visits</span></div>
      <div className={row}>
        <span className="flex items-center gap-2 font-mono text-xs"><KeyRound className="size-3.5 text-brand" /> API_KEY</span>
        <span className="font-mono text-xs text-muted-foreground">•••••••• · keychain</span>
      </div>
    </At>
    <At a={32} b={35} className="mt-3 flex items-center gap-2 font-mono text-xs"><span className="size-2 rounded-full bg-green-600" /> 200 OK · 212 ms</At>
  </>,
  <>
    <Head icon={Braces}>Extract → If / else</Head>
    <pre className={code}>
      {"{\n"}
      {'  "date": "2026-12-18",\n'}
      <span className="run-mark">{'  "visits": 132,'}</span>
      {'\n  "source": "web"\n}'}
    </pre>
    <div className="mt-3 space-y-2">
      <At a={44} b={47} className={row}><span className="font-mono text-xs text-muted-foreground">body.visits</span><span className="font-mono text-xs font-semibold">132</span></At>
      <At a={53} b={56} className={row}>
        <span className="font-mono text-xs text-muted-foreground">132 &gt; 100</span>
        <span className="flex items-center gap-1.5 font-mono text-xs font-semibold text-green-600"><Check className="size-3.5" /> true</span>
      </At>
    </div>
  </>,
  <>
    <Head icon={MessageCircle}>WhatsApp · Sales</Head>
    <div className="rounded-2xl bg-muted p-4">
      <At a={66} b={70} className="ms-auto w-fit max-w-[85%] rounded-2xl rounded-ee-md bg-[#d9fdd3] px-3.5 py-2 text-sm text-[#0a0a0a] dark:bg-[#005c4b] dark:text-white">
        Visits today: <b>132</b>. Good morning!
        <span className="mt-0.5 flex items-center justify-end gap-1 font-mono text-[10px] opacity-70">09:00 <CheckCheck className="size-3.5 text-[#53bdeb]" /></span>
      </At>
    </div>
    <ul className="mt-3 space-y-2 text-sm">
      {[["Sales", "Connected", "bg-green-600"], ["Support", "Reconnecting", "bg-amber-500"]].map(([name, state, dot]) => (
        <li key={name} className={row}>
          <span className="font-medium">{name}</span>
          <span className="flex items-center gap-2 text-muted-foreground"><span className={`size-2 rounded-full ${dot}`} />{state}</span>
        </li>
      ))}
    </ul>
  </>,
  <>
    <Head icon={Check}>Run #128 · 09:00 · 1.05 s</Head>
    <div className="overflow-hidden rounded-xl bg-muted font-mono text-xs">
      {LOG.map(([node, took, out], i) => (
        <At key={node} a={82 + 2 * i} b={85 + 2 * i} className="grid grid-cols-[1fr_4rem_3.75rem] gap-2 border-b border-border px-3 py-2.5 last:border-0">
          <span className="truncate text-foreground">{node}</span>
          <span className="text-end text-muted-foreground">{took}</span>
          <span className={`text-end ${out === "skipped" ? "text-muted-foreground" : "text-green-600"}`}>{out}</span>
        </At>
      ))}
    </div>
  </>,
];
