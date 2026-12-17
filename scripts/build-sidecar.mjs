#!/usr/bin/env node
// Builds the WhatsApp sidecar for a Rust target (by default, this machine's).
// Usage: node scripts/build-sidecar.mjs [target]
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const GOOS = { darwin: 'darwin', linux: 'linux', windows: 'windows' };
const GOARCH = { x86_64: 'amd64', aarch64: 'arm64' };

const target = process.argv[2] || execFileSync('rustc', ['--print', 'host-tuple'], { encoding: 'utf-8' }).trim();
const goos = GOOS[Object.keys(GOOS).find((os) => target.includes(os))];
const goarch = GOARCH[target.split('-')[0]];
if (!goos || !goarch) throw new Error(`Unsupported target: ${target}`);

const tauriDir = path.resolve(import.meta.dirname, '../apps/desktop/src-tauri');
const output = path.join(tauriDir, 'binaries', `whatsapp-sidecar-${target}${goos === 'windows' ? '.exe' : ''}`);

// No CGO: the sidecar's SQLite driver is pure Go, so no C compiler is needed.
execFileSync('go', ['build', '-trimpath', '-ldflags', '-s -w', '-o', output, '.'], {
    cwd: path.join(tauriDir, 'sidecar'),
    env: { ...process.env, GOOS: goos, GOARCH: goarch, CGO_ENABLED: '0' },
    stdio: 'inherit',
});
console.log(`Sidecar built: ${output}`);
