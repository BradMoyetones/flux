import assert from "node:assert/strict";
import { test } from "node:test";
import { bySystem, classify } from "./assets.ts";

// The real assets of v3.0.0
const NAMES = [
  "Flux-3.0.0-1.x86_64.rpm", "Flux-3.0.0-1.x86_64.rpm.sig", "Flux_3.0.0_aarch64.dmg", "Flux_3.0.0_amd64.AppImage",
  "Flux_3.0.0_amd64.AppImage.sig", "Flux_3.0.0_amd64.deb", "Flux_3.0.0_amd64.deb.sig", "Flux_3.0.0_x64-setup.exe",
  "Flux_3.0.0_x64-setup.exe.sig", "Flux_3.0.0_x64.dmg", "Flux_3.0.0_x64_en-US.msi", "Flux_3.0.0_x64_en-US.msi.sig",
  "Flux_aarch64.app.tar.gz", "Flux_aarch64.app.tar.gz.sig", "Flux_x64.app.tar.gz", "Flux_x64.app.tar.gz.sig", "latest.json",
];
const installers = NAMES.map((name) => classify({ name, browser_download_url: `https://x/${name}`, size: 1 })).filter((i) => i !== null);

test("keeps only installers", () => {
  assert.deepEqual(installers.map((i) => i.name).sort(), [
    "Flux-3.0.0-1.x86_64.rpm", "Flux_3.0.0_aarch64.dmg", "Flux_3.0.0_amd64.AppImage", "Flux_3.0.0_amd64.deb",
    "Flux_3.0.0_x64-setup.exe", "Flux_3.0.0_x64.dmg", "Flux_3.0.0_x64_en-US.msi",
  ]);
});

test("groups by system with the recommended one first", () => {
  const s = bySystem(installers);
  assert.deepEqual(s.windows.map((i) => i.format), ["exe", "msi"]);
  assert.deepEqual(s.macos.map((i) => i.label), ["Apple Silicon", "Intel"]);
  assert.deepEqual(s.linux.map((i) => i.format), ["AppImage", "deb", "rpm"]);
  assert.equal(s.macos[0]!.arch, "arm64");
});
