// Which installer is which, from the file names Tauri gives them (Flux_3.0.0_x64-setup.exe, Flux-3.0.0-1.x86_64.rpm…).
// Pure, so node --test can run it.

export type OS = "windows" | "macos" | "linux";
export type Arch = "x64" | "arm64";

export interface Installer {
  os: OS;
  arch: Arch;
  /** exe, msi, dmg, AppImage, deb, rpm */
  format: string;
  /** What it is, for the button */
  label: string;
  /** The one to offer first for its system and architecture */
  primary: boolean;
  name: string;
  url: string;
  size: number;
}

export const OS_NAMES: Record<OS, string> = { windows: "Windows", macos: "macOS", linux: "Linux" };

const KINDS: { test: RegExp; os: OS; format: string; label: (arch: Arch) => string; primary: boolean }[] = [
  { test: /-setup\.exe$/, os: "windows", format: "exe", label: () => "Installer", primary: true },
  { test: /\.msi$/, os: "windows", format: "msi", label: () => "MSI package", primary: false },
  { test: /\.dmg$/, os: "macos", format: "dmg", label: (a) => (a === "arm64" ? "Apple Silicon" : "Intel"), primary: true },
  { test: /\.AppImage$/, os: "linux", format: "AppImage", label: () => "AppImage", primary: true },
  { test: /\.deb$/, os: "linux", format: "deb", label: () => "Debian, Ubuntu", primary: false },
  { test: /\.rpm$/, os: "linux", format: "rpm", label: () => "Fedora, openSUSE", primary: false },
];

/** null for what is not an installer: update bundles (.app.tar.gz), signatures (.sig) and latest.json */
export function classify(asset: { name: string; browser_download_url: string; size: number }): Installer | null {
  const kind = KINDS.find((k) => k.test.test(asset.name));
  if (!kind) return null;
  const arch: Arch = /aarch64|arm64/i.test(asset.name) ? "arm64" : "x64";
  return { os: kind.os, arch, format: kind.format, label: kind.label(arch), primary: kind.primary, name: asset.name, url: asset.browser_download_url, size: asset.size };
}

/** Grouped by system, in a fixed order: the primary one first, then Apple Silicon before Intel */
export function bySystem(installers: Installer[]): Record<OS, Installer[]> {
  const order = (i: Installer) => (i.primary ? 0 : 1) * 10 + (i.arch === "arm64" ? 0 : 1) + KINDS.findIndex((k) => k.format === i.format) * 100;
  const sorted = [...installers].sort((a, b) => order(a) - order(b));
  return { windows: sorted.filter((i) => i.os === "windows"), macos: sorted.filter((i) => i.os === "macos"), linux: sorted.filter((i) => i.os === "linux") };
}

/** 16.9 MB */
export const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;
