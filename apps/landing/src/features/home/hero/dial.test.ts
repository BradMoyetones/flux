import assert from "node:assert/strict";
import { test } from "node:test";
import { INTRO_S, onDial, PERIOD_S, reachAt, START_H, ticks } from "./dial.ts";

const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`);

test("the hand reaches its start hour when the entrance ends, and the hour before it a whole day later", () => {
  close(reachAt(START_H), INTRO_S);
  close(reachAt(START_H - 1), INTRO_S + (23 / 24) * PERIOD_S);
  close(reachAt(START_H + 24), INTRO_S);
});

test("00:00 is at the top and 06:00 on the right", () => {
  const [x0, y0] = onDial(0, 1);
  close(x0, 0);
  close(y0, -1);
  const [x6, y6] = onDial(6, 1);
  close(x6, 1);
  close(y6, 0);
});

test("one tick every quarter of an hour", () => {
  assert.equal(ticks(10, 1, 2).split("M").length - 1, 96);
});
