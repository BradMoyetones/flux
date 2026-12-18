// The dial behind the headline: one day lying in perspective, drawn in line. A hand sweeps it and every scheduled
// workflow lights up as the hand reaches it, then shows its result. All CSS (home.css): the numbers come from dial.ts.
// On scroll the dial leans towards the horizon while the headline leaves.
import { Braces, GitBranch, Globe, MessageCircle, Repeat, Send, type LucideIcon } from "lucide-react";
import type { CSSProperties } from "react";
import { angleOf, INTRO_S, onDial, PERIOD_S, reachAt, START_H, ticks } from "./dial";

/** Workflows a person would schedule. `wide`: only where the sides of the dial are on screen; `phone`: the ones a phone
    shows, closer to the centre, once the headline has left */
const WORKFLOWS: { h: number; title: string; time: string; icon: LucideIcon; wide?: boolean; phone?: boolean }[] = [
  { h: 2, title: "Back up orders", time: "02:00", icon: Repeat, wide: true, phone: true },
  { h: 7.5, title: "Morning digest", time: "07:30", icon: Send, wide: true },
  { h: 9, title: "Daily visits", time: "09:00", icon: GitBranch, phone: true },
  { h: 14.5, title: "Sync invoices", time: "14:30", icon: Globe, phone: true },
  { h: 16.5, title: "Price watch", time: "16:30", icon: Braces, wide: true },
  { h: 21, title: "Remind team", time: "21:00", icon: MessageCircle, wide: true, phone: true },
];

const RIM = 500; // dial units: the dial is 1000 across
const AT = 372; // where the workflows stand
const AT_PHONE = 230;
const s = (n: number) => `${n}s`;

/** The timing shared by the dial and the clock of the caption: goes on the hero's section */
export const dialTiming = { "--period": s(PERIOD_S), "--intro": s(INTRO_S), "--start": `${angleOf(START_H)}deg`, "--h0": START_H } as CSSProperties;

/** The wide ones only where the sides of the dial are on screen, unless a phone shows them */
const hide = (w: (typeof WORKFLOWS)[number]) => (w.wide ? (w.phone ? "max-lg:hidden max-sm:block" : "max-lg:hidden") : "");

/** Where hour `h` stands on the dial, and when the hand reaches it */
function spot(h: number) {
  const [x, y] = onDial(h, AT);
  const [px, py] = onDial(h, AT_PHONE);
  return { "--x": `${50 + x / 10}%`, "--y": `${50 + y / 10}%`, "--px": `${50 + px / 10}%`, "--py": `${50 + py / 10}%`, "--fire": s(reachAt(h)) } as CSSProperties;
}

/** The face of the dial, in line: rings, a tick every quarter of an hour and the hours. The closing shows it too */
export function DialFace({ className = "" }: { className?: string }) {
  return (
    <svg viewBox={`${-RIM} ${-RIM} ${RIM * 2} ${RIM * 2}`} className={`dial-face ${className}`} fill="none" stroke="currentColor">
      {[RIM, 452, 300, 190].map((r, i) => (
        <circle key={r} r={r} pathLength={1} className="dial-ring" style={{ "--i": i } as CSSProperties} strokeOpacity={i ? 0.14 : 0.22} />
      ))}
      <circle r={326} strokeOpacity={0.1} strokeDasharray="2 7" />
      <path d={ticks(466, 10, 22)} className="dial-ticks" strokeOpacity={0.3} />
      <g className="dial-ticks" fill="currentColor" stroke="none" fontSize={15} fontFamily="var(--font-mono)" textAnchor="middle" dominantBaseline="central">
        {Array.from({ length: 24 }, (_, h) => {
          const [x, y] = onDial(h, 425);
          return (
            <text key={h} x={x} y={y} opacity={h % 6 ? 0.32 : 0.6} transform={`rotate(${angleOf(h)} ${x} ${y})`}>
              {String(h).padStart(2, "0")}
            </text>
          );
        })}
      </g>
    </svg>
  );
}

export function DayDial() {
  return (
    <div aria-hidden className="dial-room">
      <div className="dial">
        <DialFace />
        {/* The sweep: a fading wedge behind the hand */}
        <div className="dial-sweep" />
        {WORKFLOWS.map((w) => (
          <div key={w.h} data-phone={w.phone} className={`dial-spot dial-base ${hide(w)}`} style={spot(w.h)}>
            <span className="dial-ripple" />
          </div>
        ))}
      </div>
      {/* The cards: a second plane with the same tilt, painted after the floor. In one 3D context the browser sorts the
          cards and the sweep by depth, splits them and the sweep ends up over part of a card */}
      <div className="dial dial-pins">
        {WORKFLOWS.map((w) => {
          const Icon = w.icon;
          return (
            <div key={w.h} data-h={w.h} data-phone={w.phone} className={`dial-spot ${hide(w)}`} style={spot(w.h)}>
              <div className="dial-pin">
                <div className="dial-card">
                  <span className="dial-icon"><Icon className="size-3.5" /></span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] leading-tight font-semibold">{w.title}</span>
                    <span className="block font-mono text-[10.5px] leading-tight text-muted-foreground"><span className="max-sm:hidden">Every day · </span>{w.time}</span>
                  </span>
                  <span className="dial-status" />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
