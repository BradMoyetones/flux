#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import {
    intro,
    outro,
    select,
    text,
    confirm,
    spinner,
    note,
    log,
    isCancel,
    cancel
} from '@clack/prompts';
import pc from 'picocolors';
import semver from 'semver';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Files kept in sync with the version
const DESKTOP_PKG_PATH = path.join(ROOT_DIR, 'apps/desktop/package.json');
const TAURI_CONF_PATH = path.join(ROOT_DIR, 'apps/desktop/src-tauri/tauri.conf.json');
const CARGO_TOML_PATH = path.join(ROOT_DIR, 'apps/desktop/src-tauri/Cargo.toml');
const CARGO_LOCK_PATH = path.join(ROOT_DIR, 'apps/desktop/src-tauri/Cargo.lock');
const CHANGELOG_PATH = path.join(ROOT_DIR, 'apps/desktop/CHANGELOG.md');
const LATEST_RELEASE_PATH = path.join(ROOT_DIR, 'apps/desktop/releases/latest.md');
/** Every version keeps its notes here for good: the website publishes one page per file. */
const archivePath = (version) => path.join(ROOT_DIR, `apps/desktop/releases/${version}.md`);

function runCommand(command, { silent = false } = {}) {
    try {
        return execSync(command, {
            cwd: ROOT_DIR,
            encoding: 'utf-8',
            stdio: silent ? 'pipe' : 'inherit'
        });
    } catch (error) {
        if (!silent) {
            log.error(`Command failed: ${command}`);
        }
        throw error;
    }
}

function runCommandOutput(command) {
    return execSync(command, { cwd: ROOT_DIR, encoding: 'utf-8' }).trim();
}

function handleCancel(value) {
    if (isCancel(value)) {
        cancel('Cancelled.');
        process.exit(0);
    }
    return value;
}

/** Draft of the changes: commits since the last tag, grouped by type, to edit by hand. */
function draftChanges() {
    const lastTag = runCommandOutput('git describe --tags --abbrev=0');
    const groups = { New: [], Improved: [], Fixed: [] };
    for (const subject of runCommandOutput(`git log ${lastTag}..HEAD --no-merges --format=%s`).split('\n').filter(Boolean)) {
        const kind = /^feat\b/.test(subject) ? 'New' : /^fix\b/.test(subject) ? 'Fixed' : 'Improved';
        groups[kind].push(`- ${subject.replace(/^\w+(\([^)]*\))?!?: /, '')}`);
    }
    return Object.entries(groups).filter(([, items]) => items.length).map(([title, items]) => `### ${title}\n\n${items.join('\n')}`).join('\n\n');
}

/** Copies the notes in latest.md (without the YAML block) to the top of the CHANGELOG. */
function updateChangelog(version) {
    const changelog = fs.readFileSync(CHANGELOG_PATH, 'utf-8');
    if (changelog.includes(`\n## ${version}\n`)) return;
    const notes = fs.readFileSync(LATEST_RELEASE_PATH, 'utf-8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
    fs.writeFileSync(CHANGELOG_PATH, changelog.replace(/^# .*\n/, (title) => `${title}\n## ${version}\n\n${notes}\n`), 'utf-8');
}

function writeVersionFiles({ desktopPkg, targetVersion, targetTag, s }) {
    s.start(`Updating manifests to v${targetVersion}...`);

    // apps/desktop/package.json
    desktopPkg.version = targetVersion;
    fs.writeFileSync(DESKTOP_PKG_PATH, JSON.stringify(desktopPkg, null, 4) + '\n', 'utf-8');

    // apps/desktop/src-tauri/tauri.conf.json
    if (fs.existsSync(TAURI_CONF_PATH)) {
        const tauriConf = JSON.parse(fs.readFileSync(TAURI_CONF_PATH, 'utf-8'));
        tauriConf.version = targetVersion;
        fs.writeFileSync(TAURI_CONF_PATH, JSON.stringify(tauriConf, null, 4) + '\n', 'utf-8');
    }

    // apps/desktop/src-tauri/Cargo.toml
    if (fs.existsSync(CARGO_TOML_PATH)) {
        let cargoContent = fs.readFileSync(CARGO_TOML_PATH, 'utf-8');
        cargoContent = cargoContent.replace(
            /(\[package\][\s\S]*?version\s*=\s*)"[^"]+"/,
            `$1"${targetVersion}"`
        );
        fs.writeFileSync(CARGO_TOML_PATH, cargoContent, 'utf-8');
    }

    // apps/desktop/src-tauri/Cargo.lock
    if (fs.existsSync(CARGO_LOCK_PATH)) {
        const lock = fs.readFileSync(CARGO_LOCK_PATH, 'utf-8');
        fs.writeFileSync(
            CARGO_LOCK_PATH,
            lock.replace(/(name = "Flux"\r?\nversion = )"[^"]+"/, `$1"${targetVersion}"`),
            'utf-8'
        );
    }

    // apps/desktop/releases/latest.md
    const releasesDir = path.dirname(LATEST_RELEASE_PATH);
    if (!fs.existsSync(releasesDir)) {
        fs.mkdirSync(releasesDir, { recursive: true });
    }

    // `title` and `description` head the app's release notes page. The body also goes to GitHub and the
    // CHANGELOG. The date is quoted: unquoted, YAML reads it as a date and old app versions fail on it.
    const templateContent = `---
title: Flux ${targetTag}
description: What changes, in one sentence.
version: ${targetTag}
date: "${new Date().toISOString().slice(0, 10)}"
highlights:
  - title: The main change
    text: What it is for.
    to: the-main-change
---

## The main change

Describe it here.

## Changes

${draftChanges()}
`;

    fs.writeFileSync(LATEST_RELEASE_PATH, templateContent, 'utf-8');
    s.stop(`Files updated to ${pc.bold(pc.green(targetTag))}`);
}

async function main() {
    intro(pc.bgCyan(pc.black(' FLUX RELEASE ASSISTANT ')));

    // 1. Git checks
    const gitStatus = runCommandOutput('git status --porcelain');
    if (gitStatus) {
        log.warn('There are uncommitted changes:');
        console.log(pc.dim(gitStatus));

        const continueWithDirty = handleCancel(
            await confirm({
                message: 'Continue anyway?',
                initialValue: false
            })
        );

        if (!continueWithDirty) {
            cancel('Commit or stash your changes first.');
            process.exit(0);
        }
    }

    const currentBranch = runCommandOutput('git rev-parse --abbrev-ref HEAD');
    if (currentBranch !== 'main') {
        log.warn(`You are on "${currentBranch}" (releases usually go out from "main").`);
        const continueBranch = handleCancel(
            await confirm({
                message: 'Continue on this branch?',
                initialValue: false
            })
        );

        if (!continueBranch) {
            cancel('Cancelled.');
            process.exit(0);
        }
    }

    // 2. Pick the version
    if (!fs.existsSync(DESKTOP_PKG_PATH)) {
        log.error(`File not found: ${DESKTOP_PKG_PATH}`);
        process.exit(1);
    }

    const desktopPkg = JSON.parse(fs.readFileSync(DESKTOP_PKG_PATH, 'utf-8'));
    const currentVersion = semver.clean(desktopPkg.version || '0.0.0');

    if (!currentVersion) {
        log.error(`The current version "${desktopPkg.version}" is not valid semver.`);
        process.exit(1);
    }

    const nextPatch = semver.inc(currentVersion, 'patch');
    const nextMinor = semver.inc(currentVersion, 'minor');
    const nextMajor = semver.inc(currentVersion, 'major');

    const existingTags = runCommandOutput('git tag -l').split('\n').filter(Boolean);
    // A version without a tag is a release left halfway: it can be resumed.
    const isPending = !existingTags.includes(`v${currentVersion}`);

    log.info(`Current version: ${pc.bold(pc.cyan(`v${currentVersion}`))}`);

    const selectedType = handleCancel(
        await select({
            message: 'Which version do you want to release?',
            options: [
                ...(isPending
                    ? [{ value: currentVersion, label: `Resume ${pc.magenta(`v${currentVersion}`)}`, hint: 'prepared but not released' }]
                    : []),
                {
                    value: nextPatch,
                    label: `Patch  ${pc.green(`v${nextPatch}`)}`,
                    hint: 'bug fixes and small changes'
                },
                {
                    value: nextMinor,
                    label: `Minor  ${pc.cyan(`v${nextMinor}`)}`,
                    hint: 'new features, nothing breaks'
                },
                {
                    value: nextMajor,
                    label: `Major  ${pc.yellow(`v${nextMajor}`)}`,
                    hint: 'breaking or architectural changes'
                },
                {
                    value: 'custom',
                    label: 'Custom',
                    hint: 'type the version number'
                }
            ]
        })
    );

    let targetVersion = selectedType;

    if (selectedType === 'custom') {
        targetVersion = handleCancel(
            await text({
                message: 'New version (e.g. 2.1.1 or v2.1.1):',
                placeholder: nextPatch,
                validate(val) {
                    const cleaned = semver.clean(val);
                    if (!cleaned) return 'Enter a valid semver version (e.g. 2.1.1).';
                    if (semver.lte(cleaned, currentVersion)) {
                        return `It must be higher than the current one (v${currentVersion}).`;
                    }
                }
            })
        );
        targetVersion = semver.clean(targetVersion);
    }

    const targetTag = `v${targetVersion}`;

    // The tag must not exist yet
    if (existingTags.includes(targetTag)) {
        log.error(`Tag "${targetTag}" already exists in this repository.`);
        process.exit(1);
    }

    // 3. Version files and notes template
    const s = spinner();
    if (targetVersion !== currentVersion) {
        const shouldWrite = handleCancel(
            await confirm({
                message: `Change the version from v${currentVersion} to ${pc.bold(pc.cyan(targetTag))} in the files?`,
                initialValue: true
            })
        );
        if (!shouldWrite) {
            cancel('No files were changed.');
            process.exit(0);
        }
        writeVersionFiles({ desktopPkg, targetVersion, targetTag, s });
    }

    // 4. Pause to write the notes
    note(
        `File:\n${pc.bold(pc.cyan('apps/desktop/releases/latest.md'))}\n\n` +
        `Write the release notes in English and save the file before continuing.`,
        'Release notes'
    );

    const readyToCommit = handleCancel(
        await confirm({
            message: 'Have you finished editing and saved latest.md?',
            initialValue: true
        })
    );

    if (!readyToCommit) {
        log.info(`Edit the file and run the command again: you can resume ${targetTag}.`);
        process.exit(0);
    }

    // 5. Local commit and tag
    const shouldCommit = handleCancel(
        await confirm({
            message: `Create the commit and tag ${pc.bold(pc.cyan(targetTag))}?`,
            initialValue: true
        })
    );

    if (!shouldCommit) {
        log.info('Files updated, without a commit or tag.');
        process.exit(0);
    }

    updateChangelog(targetVersion);
    fs.copyFileSync(LATEST_RELEASE_PATH, archivePath(targetVersion));
    s.start(`Creating commit and tag ${targetTag}...`);

    const filesToStage = [DESKTOP_PKG_PATH, TAURI_CONF_PATH, CARGO_TOML_PATH, LATEST_RELEASE_PATH, archivePath(targetVersion), CHANGELOG_PATH];
    if (fs.existsSync(CARGO_LOCK_PATH)) {
        filesToStage.push(CARGO_LOCK_PATH);
    }

    runCommand(`git add ${filesToStage.map((f) => `"${f}"`).join(' ')}`);
    runCommand(`git commit -m "chore(release): ${targetTag}"`);
    runCommand(`git tag -a "${targetTag}" -m "Release ${targetTag}"`);

    s.stop(`Commit and tag ${pc.bold(pc.green(targetTag))} created locally.`);

    // 6. Push to GitHub
    const shouldPush = handleCancel(
        await confirm({
            message: `Push the tag and changes to origin (${currentBranch}) now?`,
            initialValue: true
        })
    );

    if (shouldPush) {
        s.start(`Pushing ${currentBranch} and tags to origin...`);
        runCommand(`git push origin ${currentBranch} --follow-tags`);
        s.stop(`Pushed ${targetTag}.`);

        outro(
            pc.green(`Release ${pc.bold(targetTag)} pushed.\nGitHub Actions builds and publishes it now.`)
        );
    } else {
        outro(
            `Release ${pc.bold(targetTag)} prepared locally.\nTo publish it, run:\n${pc.dim(`  git push origin ${currentBranch} --follow-tags`)}`
        );
    }
}

main().catch((err) => {
    log.error(`Unexpected error: ${err.message}`);
    process.exit(1);
});
