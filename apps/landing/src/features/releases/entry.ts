// A Flux release: apps/desktop/releases/<X.Y.Z>.md, written by scripts/release.mjs. The front matter is the same one the
// desktop app reads for its release notes screen; the body is Markdown.
// Pure, so node --test can run it. A missing, extra or malformed field breaks the build, never the page.
import frontMatter from "front-matter";
import { compileDoc } from "../docs/compile.ts";

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});

export const VERSION = /^\d+\.\d+\.\d+$/;

export interface Highlight {
  title: string;
  text: string;
  /** anchor of its section in the notes */
  to?: string;
}

export interface ReleaseMeta {
  /** 3.0.0 */
  version: string;
  /** v3.0.0, the git tag */
  tag: string;
  /** YYYY-MM-DD */
  date: string;
  title: string;
  description: string;
  highlights: Highlight[];
}

const KEYS = ["title", "description", "version", "date", "highlights"];

export function parseRelease(fm: unknown, version: string): ReleaseMeta {
  const fail = (why: string): never => {
    throw new Error(`releases/${version}.md: ${why}`);
  };
  const text = (o: Json, k: string): string => (typeof o[k] === "string" && o[k] ? (o[k] as string) : fail(`"${k}" is missing`));
  if (!VERSION.test(version)) fail("the file name must be a semver version (3.0.0)");
  const m = obj(fm);
  const extra = Object.keys(m).find((k) => !KEYS.includes(k));
  if (extra) fail(`"${extra}" is not a known field`);
  const tag = text(m, "version");
  if (tag !== `v${version}`) fail(`"version" must be v${version}`);
  const date = text(m, "date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('"date" must be "YYYY-MM-DD", quoted');
  const highlights = Array.isArray(m.highlights) && m.highlights.length ? m.highlights : fail('"highlights" must be a non-empty list');
  return {
    version,
    tag,
    date,
    title: text(m, "title"),
    description: text(m, "description"),
    highlights: highlights.map((raw) => {
      const h = obj(raw);
      const extraKey = Object.keys(h).find((k) => !["title", "text", "to"].includes(k));
      if (extraKey) fail(`"highlights.${extraKey}" is not a known field`);
      return { title: text(h, "title"), text: text(h, "text"), ...(h.to !== undefined && { to: text(h, "to") }) };
    }),
  };
}

/** Reads, validates and compiles one release file */
export async function compileRelease(source: string, version: string) {
  const { attributes, body } = frontMatter(source);
  const meta = parseRelease(attributes, version);
  const doc = await compileDoc(body);
  for (const { to } of meta.highlights)
    if (to && !doc.toc.some((t) => t.id === to)) throw new Error(`releases/${version}.md: there is no heading #${to}`);
  return { ...doc, meta };
}

/** Newest first */
export const byVersionDesc = (a: string, b: string) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  return y![0]! - x![0]! || y![1]! - x![1]! || y![2]! - x![2]!;
};
