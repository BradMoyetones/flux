// The maths of the hero, with no DOM so node --test can run it.
// The field is potential flow past an obstacle (the headline): a uniform stream that parts around an ellipse, plus a slow
// wobble so it never looks frozen. On scroll every particle leaves the field for a wire of the workflow graph.

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** smoothstep: 0 before `a`, 1 after `b` */
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export interface Ellipse {
  cx: number;
  cy: number;
  /** semi-axes */
  a: number;
  b: number;
}

/**
 * Velocity (px/s) at (x, y): a stream of speed `speed` to the right parting around `obstacle`, wobbling with time `t`.
 * Inside the obstacle it is null: the particle is reborn upstream.
 */
export function velocity(x: number, y: number, t: number, obstacle: Ellipse, speed: number): [number, number] | null {
  // In the obstacle's own units it is the unit circle: there the flow past a cylinder is exact
  const X = (x - obstacle.cx) / obstacle.a, Y = (y - obstacle.cy) / obstacle.b;
  const r2 = X * X + Y * Y;
  if (r2 < 1) return null;
  const r4 = r2 * r2;
  const u = 1 - (X * X - Y * Y) / r4;
  const v = (-2 * X * Y) / r4;
  // The wobble fades near the obstacle, so the stream hugs it
  const calm = 1 - 1 / r2;
  const turn = calm * 0.32 * Math.sin(y * 0.0055 + t * 0.35) * Math.sin(x * 0.0042 - t * 0.22 + 1.3);
  const vx = u * speed, vy = v * speed * (obstacle.b / obstacle.a);
  const c = Math.cos(turn), s = Math.sin(turn);
  return [vx * c - vy * s, vx * s + vy * c];
}

export type Point = [number, number];

/** A wire from one port to another: a cubic that leaves and enters along `dir` (horizontal or vertical layout) */
export interface Wire {
  from: Point;
  to: Point;
  vertical: boolean;
}

/** Point at u ∈ [0, 1] along the wire */
export function wirePoint({ from, to, vertical }: Wire, u: number): Point {
  const k = vertical ? Math.max(40, Math.abs(to[1] - from[1]) * 0.5) : Math.max(40, Math.abs(to[0] - from[0]) * 0.5);
  const c1: Point = vertical ? [from[0], from[1] + k] : [from[0] + k, from[1]];
  const c2: Point = vertical ? [to[0], to[1] - k] : [to[0] - k, to[1]];
  const m = 1 - u;
  const a = m * m * m, b = 3 * m * m * u, c = 3 * m * u * u, d = u * u * u;
  return [a * from[0] + b * c1[0] + c * c2[0] + d * to[0], a * from[1] + b * c1[1] + c * c2[1] + d * to[1]];
}

/** Approximate length, to move packets at the same speed on short and long wires */
export function wireLength(w: Wire, steps = 24): number {
  let len = 0;
  let prev = wirePoint(w, 0);
  for (let i = 1; i <= steps; i++) {
    const p = wirePoint(w, i / steps);
    len += Math.hypot(p[0] - prev[0], p[1] - prev[1]);
    prev = p;
  }
  return len;
}

/**
 * Where the run is: `step` is the node running now (−1 before it starts), and `done` whether the run finished.
 * Each node takes `stepS` seconds; after the last one the result stays `holdS` seconds, then it starts over.
 */
export function runState(t: number, nodes: number, stepS: number, holdS: number): { step: number; done: boolean } {
  const cycle = nodes * stepS + holdS;
  const at = ((t % cycle) + cycle) % cycle;
  const step = Math.floor(at / stepS);
  return step >= nodes ? { step: nodes, done: true } : { step, done: false };
}
