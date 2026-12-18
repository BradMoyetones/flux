import assert from "node:assert/strict";
import { test } from "node:test";
import { runState, smooth, velocity, wireLength, wirePoint } from "./flow.ts";

const box = { cx: 500, cy: 300, a: 200, b: 100 };

test("far from the headline the stream runs right at its speed, wobbling a little", () => {
  for (const [x, y, t] of [[-5000, 300, 0], [-4000, 900, 3], [-6000, -200, 11]]) {
    const [vx, vy] = velocity(x!, y!, t!, box, 80)!;
    assert.ok(Math.abs(Math.hypot(vx, vy) - 80) < 1);
    assert.ok(Math.abs(Math.atan2(vy, vx)) <= 0.33);
  }
});

test("the stream never enters the headline, and parts around it", () => {
  assert.equal(velocity(500, 300, 0, box, 80), null);
  // On the leading edge, above the axis, the flow turns up and away
  const [, vy] = velocity(500 - 220, 300 - 40, 0, box, 80)!;
  assert.ok(vy < 0);
  // Right on top of the ellipse it is fastest (twice the stream for a cylinder)
  const [top] = velocity(500, 300 - 101, 0, box, 80)!;
  assert.ok(top > 150);
});

test("wires start and end on their ports", () => {
  const w = { from: [10, 20] as [number, number], to: [300, 120] as [number, number], vertical: false };
  assert.deepEqual(wirePoint(w, 0), [10, 20]);
  assert.deepEqual(wirePoint(w, 1), [300, 120]);
  assert.ok(wireLength(w) >= Math.hypot(290, 100));
});

test("the run goes node by node, holds the result and starts over", () => {
  assert.deepEqual(runState(0, 5, 1, 2), { step: 0, done: false });
  assert.deepEqual(runState(4.5, 5, 1, 2), { step: 4, done: false });
  assert.deepEqual(runState(6, 5, 1, 2), { step: 5, done: true });
  assert.deepEqual(runState(7.2, 5, 1, 2), { step: 0, done: false });
});

test("smooth is a step from a to b", () => {
  assert.equal(smooth(0.2, 0.4, 0.1), 0);
  assert.equal(smooth(0.2, 0.4, 0.5), 1);
  assert.ok(Math.abs(smooth(0.2, 0.4, 0.3) - 0.5) < 1e-9);
});
