// The releases, read from apps/desktop/releases (the same files the app ships) and compiled once per build.
// package.json lists @flux/desktop only for this: without it, Vercel skips the deploy of a release as "not affected".
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { cacheLife } from "next/cache";
import { mdxComponents } from "@/features/docs/mdx-components";
import { byVersionDesc, compileRelease, VERSION, type ReleaseMeta } from "./entry.ts";

// next build runs in apps/landing
const DIR = () => path.join(process.cwd(), "../desktop/releases");
const read = async (version: string) => compileRelease(await readFile(path.join(DIR(), `${version}.md`), "utf8"), version);

/** Published versions, newest first (latest.md is the app's copy of the newest one) */
export async function listVersions(): Promise<string[]> {
  "use cache";
  cacheLife("max");
  return (await readdir(DIR())).map((f) => f.replace(/\.md$/, "")).filter((v) => VERSION.test(v)).sort(byVersionDesc);
}

/** The notes of one version, with their body ready to render */
export async function getRelease(version: string) {
  "use cache";
  cacheLife("max");
  const { meta, toc, Content } = await read(version);
  return { meta, toc, body: <Content components={mdxComponents} /> };
}

/** Without components: the sitemap and the share images use it too */
export async function getReleaseMeta(version: string): Promise<ReleaseMeta> {
  "use cache";
  cacheLife("max");
  return (await read(version)).meta;
}

export async function listReleases(): Promise<ReleaseMeta[]> {
  return Promise.all((await listVersions()).map(getReleaseMeta));
}
