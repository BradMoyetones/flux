#!/usr/bin/env node
// Renders the DMG background (apps/desktop/src-tauri/dmg/background.html) to background.tiff, 1x + 2x for Retina,
// and opens a preview of the installer window without building the app: a stand-in Flux.app with the real icon,
// laid out by create-dmg with the same options Tauri passes to its own copy of that script (bundle_dmg.sh).
// macOS only. Needs a Chromium browser (set CHROME to its binary if it is not found) and `brew install create-dmg`.
// Usage: node scripts/dmg-preview.mjs [--no-open]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const tauriDir = path.resolve(import.meta.dirname, '../apps/desktop/src-tauri');
const { dmg } = JSON.parse(readFileSync(path.join(tauriDir, 'tauri.conf.json'), 'utf-8')).bundle.macOS;
const { width, height } = dmg.windowSize;
const background = path.join(tauriDir, dmg.background);
const source = path.join(path.dirname(background), 'background.html');

const BROWSERS = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];
const browser = process.env.CHROME || BROWSERS.find(existsSync);
if (!browser) throw new Error('No Chromium browser found: set CHROME to its binary');

const work = mkdtempSync(path.join(tmpdir(), 'flux-dmg-'));
const render = (scale) => {
    const out = path.join(work, `background@${scale}x.png`);
    execFileSync(browser, [
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        '--allow-file-access-from-files',
        `--force-device-scale-factor=${scale}`,
        `--window-size=${width},${height}`,
        `--screenshot=${out}`,
        pathToFileURL(source).href,
    ], { stdio: 'ignore' });
    return out;
};
// One TIFF with both sizes: Finder picks the sharp one on Retina screens (two PNGs do not work).
execFileSync('tiffutil', ['-cathidpicheck', render(1), render(2), '-out', background]);
console.log(`Background rendered: ${background}`);

// A stand-in app: Finder only needs its icon.
const app = path.join(work, 'src', 'Flux.app');
mkdirSync(path.join(app, 'Contents/Resources'), { recursive: true });
mkdirSync(path.join(app, 'Contents/MacOS'));
execFileSync('cp', [path.join(tauriDir, 'icons/icon.icns'), path.join(app, 'Contents/Resources/icon.icns')]);
writeFileSync(
    path.join(app, 'Contents/Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Flux</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`
);

const out = path.join(work, 'Flux-preview.dmg');
// The same options as tauri-bundler's dmg/mod.rs, read from tauri.conf.json.
execFileSync('create-dmg', [
    '--volname', 'Flux',
    '--volicon', path.join(tauriDir, 'icons/icon.icns'),
    '--background', background,
    '--window-size', String(width), String(height),
    '--icon-size', '128',
    '--text-size', '16',
    '--icon', 'Flux.app', String(dmg.appPosition.x), String(dmg.appPosition.y),
    '--app-drop-link', String(dmg.applicationFolderPosition.x), String(dmg.applicationFolderPosition.y),
    '--hide-extension', 'Flux.app',
    '--no-internet-enable',
    out,
    path.dirname(app),
], { stdio: 'inherit' });

if (process.argv.includes('--no-open')) {
    console.log(`Preview: ${out}`);
} else {
    execFileSync('open', [out]);
    console.log('Preview opened. Eject the "Flux" volume when done.');
}
rmSync(path.join(work, 'src'), { recursive: true, force: true });
