import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { compileRelease, parseRelease, VERSION } from "./entry.ts";

const DIR = new URL("../../../../desktop/releases/", import.meta.url);
const versions = readdirSync(DIR).map((f) => f.replace(/\.md$/, "")).filter((v) => VERSION.test(v));

test("every published release compiles, and its highlights point to real headings", async () => {
  assert.ok(versions.length >= 5);
  for (const v of versions) {
    const { meta, toc } = await compileRelease(readFileSync(new URL(`${v}.md`, DIR), "utf8"), v);
    assert.equal(meta.tag, `v${v}`);
    assert.ok(toc.length > 0);
  }
});

test("a malformed front matter breaks the build, not the page", () => {
  const ok = { title: "T", description: "D", version: "v1.0.0", date: "2026-01-01", highlights: [{ title: "a", text: "b" }] };
  assert.doesNotThrow(() => parseRelease(ok, "1.0.0"));
  assert.throws(() => parseRelease({ ...ok, version: "v1.0.1" }, "1.0.0"), /must be v1.0.0/);
  assert.throws(() => parseRelease({ ...ok, date: "17 de diciembre" }, "1.0.0"), /YYYY-MM-DD/);
  assert.throws(() => parseRelease({ ...ok, tag: "x" }, "1.0.0"), /not a known field/);
  assert.throws(() => parseRelease({ ...ok, highlights: [] }, "1.0.0"), /non-empty/);
});
