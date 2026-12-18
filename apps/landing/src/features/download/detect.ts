// The visitor's system and, where the browser says it, the architecture. Client only.
import type { Arch, OS } from "./assets.ts";

type UAData = { platform?: string; getHighEntropyValues?: (hints: string[]) => Promise<{ architecture?: string }> };

export async function detect(): Promise<{ os: OS | null; arch: Arch | null }> {
  const data = (navigator as Navigator & { userAgentData?: UAData }).userAgentData;
  const platform = (data?.platform || navigator.userAgent).toLowerCase();
  // Phones and tablets: there is no Flux for them
  if (/android|iphone|ipad|cros/.test(navigator.userAgent.toLowerCase()) || navigator.maxTouchPoints > 1 && /mac/.test(platform)) return { os: null, arch: null };
  const os: OS | null = /win/.test(platform) ? "windows" : /mac/.test(platform) ? "macos" : /linux/.test(platform) ? "linux" : null;
  // Every Mac browser reports "Intel" in its user agent; only Chromium tells the truth, through client hints
  const hint = await data?.getHighEntropyValues?.(["architecture"]).catch(() => null);
  const arch: Arch | null = hint?.architecture === "arm" ? "arm64" : hint?.architecture === "x86" ? "x64" : os && os !== "macos" ? "x64" : null;
  return { os, arch };
}
