"use client";
// The living hero, on a 2D canvas with no libraries:
// - on arrival, a stream of particles flows past the headline, parting around it like water (flow.ts); the pointer
//   stirs it;
// - on scroll, each particle leaves the stream for a wire of the workflow (graph.ts): the streams become the wires, the
//   nodes appear and the workflow runs, node by node, as it does in the app.
// Trails are grouped by age: about 26 000 segments in 3 × TRAIL stroke() calls per frame.
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { clamp01, lerp, runState, smooth, velocity, wireLength, wirePoint, type Ellipse, type Wire } from "./flow";
import { EDGES, NODES, RUN, TALL_BELOW } from "./graph";

const DESKTOP = 900, MOBILE = 420; // particles
const TRAIL = 30; // points per trail
const SPEED = 120; // px/s of the stream
const PACKET = 150; // px/s of the data along the wires
const PACKET_EVERY = 24; // one particle in this many stays as a packet on the wires; the rest dissolve into them
const STEP_S = 0.9, HOLD_S = 1.8; // each node of the run, and the pause after it
const INTRO_S = 1.6;
const POINTER_R = 130;
const MAX_SPEED = 360; // px/s: on its way to a wire nothing streaks across the screen

const PAUSED = "flux-hero-paused";
const listeners = new Set<() => void>();
const paused = {
  get: () => {
    try {
      return localStorage.getItem(PAUSED) === "1";
    } catch {
      return false;
    }
  },
  toggle: () => {
    try {
      localStorage.setItem(PAUSED, paused.get() ? "0" : "1");
    } catch {}
    listeners.forEach((l) => l());
  },
  subscribe: (l: () => void) => {
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  },
};

export function FlowScene() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const section = canvas.closest("section")!;
    const stage = canvas.parentElement!;
    const text = stage.querySelector<HTMLElement>("[data-hero-text]")!;
    const nodeEls = NODES.map((n) => stage.querySelector<HTMLElement>(`[data-node="${n.id}"]`)!);
    const ctx = canvas.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;

    let w = 0, h = 0, ink = "#000", brand = "#f26a2e";
    let room = 0, top = 0, tall = false;
    let obstacle: Ellipse = { cx: 0, cy: 0, a: 1, b: 1 };
    let wires: Wire[] = [], lengths: number[] = [];
    let n = 0;
    let fx = new Float32Array(0), fy = fx, u = fx, stagger = fx, hx = fx, hy = fx;
    let edge = new Uint8Array(0);
    let head = 0; // newest slot of the trails
    let frame = 0, last = 0, time = 0, intro = 0, runFrom = 0;
    let stop = paused.get();
    let px = -1e4, py = -1e4; // pointer
    const ages: Path2D[] = [], packets: Path2D[] = [], hot: Path2D[] = [];

    const colors = () => {
      const cs = getComputedStyle(canvas);
      ink = cs.color;
      brand = cs.getPropertyValue("--brand").trim() || brand;
    };

    const spawn = (i: number, anywhere: boolean) => {
      for (let tries = 0; tries < 20; tries++) {
        const x = anywhere ? Math.random() * w : -Math.random() * 60;
        const y = Math.random() * h;
        if (velocity(x, y, time, obstacle, SPEED)) {
          fx[i] = x;
          fy[i] = y;
          return;
        }
      }
    };

    /** Forget a trail: it starts again where the particle is now (no line across the screen) */
    const reset = (i: number, x: number, y: number) => {
      for (let k = 0; k < TRAIL; k++) {
        hx[i * TRAIL + k] = x;
        hy[i * TRAIL + k] = y;
      }
    };

    const measure = () => {
      w = stage.clientWidth;
      h = stage.clientHeight;
      room = section.offsetHeight - h;
      top = section.offsetTop;
      tall = w < TALL_BELOW;
      const dpr = Math.min(2, devicePixelRatio);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // The headline is the obstacle; a little larger so the stream keeps its distance
      obstacle = { cx: text.offsetLeft + text.offsetWidth / 2, cy: text.offsetTop + text.offsetHeight / 2, a: text.offsetWidth * 0.56, b: text.offsetHeight * 0.62 };
      // Ports: the nodes are centred on their offset (translate −50 %), which ignores transforms
      const box = (id: string) => {
        const el = nodeEls[NODES.findIndex((x) => x.id === id)]!;
        return { x: el.offsetLeft, y: el.offsetTop, hw: el.offsetWidth / 2, hh: el.offsetHeight / 2 };
      };
      wires = EDGES.map(([a, b]) => {
        const s = box(a), e = box(b);
        return tall
          ? { from: [s.x, s.y + s.hh], to: [e.x, e.y - e.hh], vertical: true }
          : { from: [s.x + s.hw, s.y], to: [e.x - e.hw, e.y], vertical: false };
      });
      lengths = wires.map((x) => wireLength(x));
      const count = w < 640 ? MOBILE : DESKTOP;
      if (count === n) return;
      n = count;
      fx = new Float32Array(n);
      fy = new Float32Array(n);
      u = new Float32Array(n);
      stagger = new Float32Array(n);
      edge = new Uint8Array(n);
      hx = new Float32Array(n * TRAIL);
      hy = new Float32Array(n * TRAIL);
      for (let i = 0; i < n; i++) {
        spawn(i, true);
        reset(i, fx[i]!, fy[i]!);
        edge[i] = i % EDGES.length;
        u[i] = (i * 0.61803) % 1;
        stagger[i] = (i * 0.7548) % 1;
      }
    };

    /** How far particle `i` has left the stream for its wire (0 stream, 1 wire) */
    const pull = (i: number, morph: number) => smooth(0, 1, morph * 2 - stagger[i]!);

    const step = (dt: number, p: number) => {
      const morph = smooth(0.12, 0.62, p);
      head = (head + 1) % TRAIL;
      for (let i = 0; i < n; i++) {
        let x = fx[i]!, y = fy[i]!;
        const m = pull(i, morph);
        const e = edge[i]!;
        if (dt) {
          u[i] = u[i]! + (dt * PACKET) / lengths[e]!;
          const wrapped = u[i]! >= 1;
          if (wrapped) u[i] = u[i]! - 1;
          const [tx, ty] = wirePoint(wires[e]!, u[i]!);
          const v = velocity(x, y, time, obstacle, SPEED);
          if (m < 0.3 && (!v || x > w + 40 || y < -40 || y > h + 40)) {
            // Out of the stream: reborn upstream, with a fresh trail
            spawn(i, false);
            reset(i, fx[i]!, fy[i]!);
            continue;
          }
          if (wrapped && m > 0.9) {
            // Back to the start of its wire: jump there instead of flying back across the graph
            fx[i] = tx;
            fy[i] = ty;
            reset(i, tx, ty);
            continue;
          }
          let vx = v ? v[0] : 0, vy = v ? v[1] : 0;
          const dx = x - px, dy = y - py, r = Math.hypot(dx, dy);
          if (r < POINTER_R && r > 1) {
            // The pointer stirs: a push that turns into a swirl
            const f = (1 - r / POINTER_R) ** 2 * 160;
            vx += (dx / r) * f - (dy / r) * f * 0.6;
            vy += (dy / r) * f + (dx / r) * f * 0.6;
          }
          // Towards its point on the wire: a spring that tightens as the graph assembles
          const k = lerp(1.5, 14, m);
          let mx = vx * (1 - m) + (tx - x) * k * m, my = vy * (1 - m) + (ty - y) * k * m;
          const speed = Math.hypot(mx, my);
          if (speed > MAX_SPEED) {
            mx *= MAX_SPEED / speed;
            my *= MAX_SPEED / speed;
          }
          x += mx * dt;
          y += my * dt;
          fx[i] = x;
          fy[i] = y;
        }
        // Once on the wire, drawn exactly on it (the spring lags a little on the curves)
        const snap = smooth(0.85, 1, m);
        let dx = x, dy = y;
        if (snap > 0) {
          const [tx, ty] = wirePoint(wires[e]!, u[i]!);
          dx = lerp(x, tx, snap);
          dy = lerp(y, ty, snap);
        }
        hx[i * TRAIL + head] = dx;
        hy[i * TRAIL + head] = dy;
      }
    };

    const draw = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      const moving = !stop && !still;
      if (moving) time += dt;
      intro = still ? 1 : Math.min(1, intro + dt / INTRO_S);

      // The scroll: 0 at the top, 1 when the hero lets go
      const p = still || room <= 0 ? 0 : clamp01((scrollY - top) / room);
      text.style.transform = p ? `translate3d(0, ${-p * h * 0.45}px, 0)` : "";
      text.style.opacity = p ? String(1 - smooth(0.04, 0.3, p)) : "";
      text.style.pointerEvents = p > 0.2 ? "none" : "";

      step(moving ? dt : 0, p);

      // The run starts once the graph is in place
      const ready = p > 0.68;
      if (!ready) runFrom = time;
      const run = ready ? runState(time - runFrom, RUN.length, STEP_S, HOLD_S) : { step: -1, done: false };
      const active = run.step > 0 && !run.done ? EDGES.findIndex(([a, b]) => a === RUN[run.step - 1] && b === RUN[run.step]) : -1;
      NODES.forEach((node, k) => {
        const el = nodeEls[k]!;
        const o = smooth(0.32 + k * 0.035, 0.58 + k * 0.035, p);
        el.style.opacity = String(o);
        el.style.transform = `translate(-50%, -50%) scale(${0.9 + 0.1 * o})`;
        const at = RUN.indexOf(node.id);
        el.dataset.state = !ready || at < 0 ? "idle" : at < run.step || run.done ? "done" : at === run.step ? "running" : "idle";
      });

      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      // The wires themselves, faint, under the data
      const wireAlpha = smooth(0.4, 0.72, p) * 0.22;
      if (wireAlpha > 0) {
        ctx.globalAlpha = wireAlpha;
        ctx.strokeStyle = ink;
        ctx.lineWidth = 1.5;
        for (const wire of wires) {
          ctx.beginPath();
          for (let s = 0; s <= 32; s++) {
            const [x, y] = wirePoint(wire, s / 32);
            if (s) ctx.lineTo(x, y);
            else ctx.moveTo(x, y);
          }
          ctx.stroke();
        }
      }

      for (let k = 0; k < TRAIL - 1; k++) {
        ages[k] = new Path2D();
        packets[k] = new Path2D();
        hot[k] = new Path2D();
      }
      const morph = smooth(0.12, 0.62, p);
      for (let i = 0; i < n; i++) {
        const packet = i % PACKET_EVERY === 0;
        if (!packet && morph > 0.99) continue;
        const set = !packet ? ages : active >= 0 && edge[i] === active ? hot : packets;
        const base = i * TRAIL;
        for (let k = 0; k < TRAIL - 1; k++) {
          // k = 0 is the oldest segment
          const a = (head + 1 + k) % TRAIL, b = (head + 2 + k) % TRAIL;
          const path = set[k]!;
          path.moveTo(hx[base + a]!, hy[base + a]!);
          path.lineTo(hx[base + b]!, hy[base + b]!);
        }
      }
      // The stream fades as it reaches the wires; the packets grow from it
      const fieldAlpha = 0.75 * (1 - smooth(0.25, 0.85, morph)) * intro;
      const packetAlpha = lerp(0.75, 0.9, morph) * intro;
      ctx.lineWidth = lerp(1, 2, morph);
      for (let k = 0; k < TRAIL - 1; k++) {
        const age = (k + 1) / (TRAIL - 1);
        ctx.strokeStyle = ink;
        ctx.globalAlpha = age * age * fieldAlpha;
        ctx.stroke(ages[k]!);
        ctx.globalAlpha = age * age * packetAlpha;
        ctx.stroke(packets[k]!);
        ctx.strokeStyle = brand;
        ctx.globalAlpha = age * packetAlpha;
        ctx.stroke(hot[k]!);
      }
      ctx.globalAlpha = 1;
      if (!still) frame = requestAnimationFrame(draw);
    };

    colors();
    measure();
    if (still) {
      // A still frame of the stream: let it run for a moment, then draw once
      for (let s = 0; s < 40; s++) {
        time += 1 / 30;
        step(1 / 30, 0);
      }
    }
    draw(performance.now());
    const redraw = () => {
      if (still) draw(performance.now());
    };
    const ro = new ResizeObserver(() => {
      measure();
      redraw();
    });
    ro.observe(stage);
    void document.fonts.ready.then(() => {
      measure();
      redraw();
    });
    const theme = new MutationObserver(() => {
      colors();
      redraw();
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    // Animate only while the hero is on screen
    const io = new IntersectionObserver(([e]) => {
      cancelAnimationFrame(frame);
      last = 0;
      if (e!.isIntersecting && !still) frame = requestAnimationFrame(draw);
    });
    io.observe(stage);
    const point = (e: PointerEvent) => {
      const b = stage.getBoundingClientRect();
      px = e.clientX - b.left;
      py = e.clientY - b.top;
    };
    const leave = () => {
      px = py = -1e4;
    };
    if (fine && !still) {
      addEventListener("pointermove", point, { passive: true });
      document.documentElement.addEventListener("pointerleave", leave);
    }
    const unsubscribe = paused.subscribe(() => {
      stop = paused.get();
    });
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      theme.disconnect();
      io.disconnect();
      unsubscribe();
      removeEventListener("pointermove", point);
      document.documentElement.removeEventListener("pointerleave", leave);
    };
  }, []);

  return <canvas ref={ref} aria-hidden className="pointer-events-none absolute inset-0 size-full text-foreground" />;
}

/** The caption and the pause (WCAG 2.2.2: what moves on its own can be stopped). Remembered */
export function FlowCaption() {
  const stopped = useSyncExternalStore(paused.subscribe, paused.get, () => false);
  const Icon = stopped ? Play : Pause;
  return (
    <p className="flex items-center gap-1.5 rounded-lg bg-background/80 ps-2.5 pe-1 font-mono text-xs text-muted-foreground backdrop-blur-sm">
      FIG. 01 · Flux
      <button
        type="button"
        onClick={paused.toggle}
        aria-label={stopped ? "Resume the animation" : "Pause the animation"}
        className="grid size-6 place-items-center rounded-md transition-colors hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none motion-reduce:hidden"
      >
        <Icon className="size-3" aria-hidden />
      </button>
    </p>
  );
}
