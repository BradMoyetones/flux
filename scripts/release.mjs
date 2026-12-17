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

// Rutas de archivos a sincronizar
const DESKTOP_PKG_PATH = path.join(ROOT_DIR, 'apps/desktop/package.json');
const TAURI_CONF_PATH = path.join(ROOT_DIR, 'apps/desktop/src-tauri/tauri.conf.json');
const CARGO_TOML_PATH = path.join(ROOT_DIR, 'apps/desktop/src-tauri/Cargo.toml');
const CARGO_LOCK_PATH = path.join(ROOT_DIR, 'apps/desktop/src-tauri/Cargo.lock');
const CHANGELOG_PATH = path.join(ROOT_DIR, 'apps/desktop/CHANGELOG.md');
const LATEST_RELEASE_PATH = path.join(ROOT_DIR, 'apps/desktop/releases/latest.md');

function runCommand(command, { silent = false } = {}) {
    try {
        return execSync(command, {
            cwd: ROOT_DIR,
            encoding: 'utf-8',
            stdio: silent ? 'pipe' : 'inherit'
        });
    } catch (error) {
        if (!silent) {
            log.error(`Error al ejecutar comando: ${command}`);
        }
        throw error;
    }
}

function runCommandOutput(command) {
    return execSync(command, { cwd: ROOT_DIR, encoding: 'utf-8' }).trim();
}

function handleCancel(value) {
    if (isCancel(value)) {
        cancel('Operación cancelada por el usuario.');
        process.exit(0);
    }
    return value;
}

/** Borrador de los cambios: los commits desde el último tag, por tipo, para editarlos a mano. */
function draftChanges() {
    const lastTag = runCommandOutput('git describe --tags --abbrev=0');
    const groups = { New: [], Improved: [], Fixed: [] };
    for (const subject of runCommandOutput(`git log ${lastTag}..HEAD --no-merges --format=%s`).split('\n').filter(Boolean)) {
        const kind = /^feat\b/.test(subject) ? 'New' : /^fix\b/.test(subject) ? 'Fixed' : 'Improved';
        groups[kind].push(`- ${subject.replace(/^\w+(\([^)]*\))?!?: /, '')}`);
    }
    return Object.entries(groups).filter(([, items]) => items.length).map(([title, items]) => `### ${title}\n\n${items.join('\n')}`).join('\n\n');
}

/** Copia las notas de latest.md (sin el bloque YAML) al principio del CHANGELOG. */
function updateChangelog(version) {
    const changelog = fs.readFileSync(CHANGELOG_PATH, 'utf-8');
    if (changelog.includes(`\n## ${version}\n`)) return;
    const notes = fs.readFileSync(LATEST_RELEASE_PATH, 'utf-8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
    fs.writeFileSync(CHANGELOG_PATH, changelog.replace(/^# .*\n/, (title) => `${title}\n## ${version}\n\n${notes}\n`), 'utf-8');
}

function writeVersionFiles({ desktopPkg, targetVersion, targetTag, s }) {
    s.start(`Actualizando manifiestos a v${targetVersion}...`);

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

    // `title` y `description` encabezan la página de novedades de la app. El cuerpo va también a
    // GitHub y al CHANGELOG, en inglés. La fecha lleva comillas: sin ellas YAML no la lee como texto.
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
    s.stop(`Archivos sincronizados a ${pc.bold(pc.green(targetTag))}`);
}

async function main() {
    intro(pc.bgCyan(pc.black(' FLUX RELEASE ASSISTANT ')));

    // 1. Verificaciones previas de Git
    const gitStatus = runCommandOutput('git status --porcelain');
    if (gitStatus) {
        log.warn('Existen cambios sin confirmar en el directorio de trabajo:');
        console.log(pc.dim(gitStatus));

        const continueWithDirty = handleCancel(
            await confirm({
                message: '¿Deseas continuar a pesar de los cambios pendientes?',
                initialValue: false
            })
        );

        if (!continueWithDirty) {
            cancel('Por favor realiza commit o stash de tus cambios antes de continuar.');
            process.exit(0);
        }
    }

    const currentBranch = runCommandOutput('git rev-parse --abbrev-ref HEAD');
    if (currentBranch !== 'main') {
        log.warn(`La rama activa es "${currentBranch}" (se recomienda publicar desde "main").`);
        const continueBranch = handleCancel(
            await confirm({
                message: '¿Continuar en esta rama?',
                initialValue: false
            })
        );

        if (!continueBranch) {
            cancel('Operación cancelada.');
            process.exit(0);
        }
    }

    // 2. Determinar versiones semver
    if (!fs.existsSync(DESKTOP_PKG_PATH)) {
        log.error(`No se encontró el archivo: ${DESKTOP_PKG_PATH}`);
        process.exit(1);
    }

    const desktopPkg = JSON.parse(fs.readFileSync(DESKTOP_PKG_PATH, 'utf-8'));
    const currentVersion = semver.clean(desktopPkg.version || '0.0.0');

    if (!currentVersion) {
        log.error(`La versión actual "${desktopPkg.version}" no es un semver válido.`);
        process.exit(1);
    }

    const nextPatch = semver.inc(currentVersion, 'patch');
    const nextMinor = semver.inc(currentVersion, 'minor');
    const nextMajor = semver.inc(currentVersion, 'major');

    const existingTags = runCommandOutput('git tag -l').split('\n').filter(Boolean);
    // Una versión sin tag es una release que se dejó a medias: se puede retomar.
    const isPending = !existingTags.includes(`v${currentVersion}`);

    log.info(`Versión actual: ${pc.bold(pc.cyan(`v${currentVersion}`))}`);

    const selectedType = handleCancel(
        await select({
            message: 'Selecciona el tipo de versión a publicar:',
            options: [
                ...(isPending
                    ? [{ value: currentVersion, label: `Retomar ${pc.magenta(`v${currentVersion}`)}`, hint: 'preparada pero sin publicar' }]
                    : []),
                {
                    value: nextPatch,
                    label: `Patch  ${pc.green(`v${nextPatch}`)}`,
                    hint: 'corrección de errores y cambios menores'
                },
                {
                    value: nextMinor,
                    label: `Minor  ${pc.cyan(`v${nextMinor}`)}`,
                    hint: 'nuevas funcionalidades compatibles'
                },
                {
                    value: nextMajor,
                    label: `Major  ${pc.yellow(`v${nextMajor}`)}`,
                    hint: 'cambios incompatibles o arquitecturales'
                },
                {
                    value: 'custom',
                    label: 'Personalizada',
                    hint: 'especificar manualmente número de versión'
                }
            ]
        })
    );

    let targetVersion = selectedType;

    if (selectedType === 'custom') {
        targetVersion = handleCancel(
            await text({
                message: 'Introduce la nueva versión (ej. 2.1.1 o v2.1.1):',
                placeholder: nextPatch,
                validate(val) {
                    const cleaned = semver.clean(val);
                    if (!cleaned) return 'Debes introducir una versión semver válida (ej. 2.1.1).';
                    if (semver.lte(cleaned, currentVersion)) {
                        return `La versión debe ser mayor a la actual (v${currentVersion}).`;
                    }
                }
            })
        );
        targetVersion = semver.clean(targetVersion);
    }

    const targetTag = `v${targetVersion}`;

    // Validar si el tag ya existe
    if (existingTags.includes(targetTag)) {
        log.error(`El tag "${targetTag}" ya existe en este repositorio.`);
        process.exit(1);
    }

    // 3. Sincronización de archivos y plantilla
    const s = spinner();
    if (targetVersion !== currentVersion) {
        const shouldWrite = handleCancel(
            await confirm({
                message: `¿Cambiar la versión de v${currentVersion} a ${pc.bold(pc.cyan(targetTag))} en los archivos?`,
                initialValue: true
            })
        );
        if (!shouldWrite) {
            cancel('No se modificó ningún archivo.');
            process.exit(0);
        }
        writeVersionFiles({ desktopPkg, targetVersion, targetTag, s });
    }

    // 4. Pausa guiada para redactar las notas
    note(
        `Ruta del archivo:\n${pc.bold(pc.cyan('apps/desktop/releases/latest.md'))}\n\n` +
        `Escribe las notas de la versión y guarda el archivo antes de continuar.`,
        'Redacción de Release Notes'
    );

    const readyToCommit = handleCancel(
        await confirm({
            message: '¿Has terminado de editar y guardar latest.md?',
            initialValue: true
        })
    );

    if (!readyToCommit) {
        log.info(`Edita el archivo y vuelve a ejecutar el comando: podrás retomar ${targetTag}.`);
        process.exit(0);
    }

    // 5. Commit y Tag local
    const shouldCommit = handleCancel(
        await confirm({
            message: `¿Crear commit y tag ${pc.bold(pc.cyan(targetTag))}?`,
            initialValue: true
        })
    );

    if (!shouldCommit) {
        log.info('Archivos actualizados sin commit ni tag en Git.');
        process.exit(0);
    }

    updateChangelog(targetVersion);
    s.start(`Creando commit y tag ${targetTag}...`);

    const filesToStage = [DESKTOP_PKG_PATH, TAURI_CONF_PATH, CARGO_TOML_PATH, LATEST_RELEASE_PATH, CHANGELOG_PATH];
    if (fs.existsSync(CARGO_LOCK_PATH)) {
        filesToStage.push(CARGO_LOCK_PATH);
    }

    runCommand(`git add ${filesToStage.map((f) => `"${f}"`).join(' ')}`);
    runCommand(`git commit -m "chore(release): ${targetTag}"`);
    runCommand(`git tag -a "${targetTag}" -m "Release ${targetTag}"`);

    s.stop(`Commit y tag ${pc.bold(pc.green(targetTag))} creados localmente.`);

    // 6. Push a GitHub
    const shouldPush = handleCancel(
        await confirm({
            message: `¿Subir el tag y cambios a origin (${currentBranch}) ahora?`,
            initialValue: true
        })
    );

    if (shouldPush) {
        s.start(`Subiendo a origin ${currentBranch} con tags...`);
        runCommand(`git push origin ${currentBranch} --follow-tags`);
        s.stop(`Cambios y tag ${targetTag} subidos.`);

        outro(
            pc.green(`Release ${pc.bold(targetTag)} publicado con éxito.\nEl workflow de GitHub Actions iniciará la compilación automáticamente.`)
        );
    } else {
        outro(
            `Release ${pc.bold(targetTag)} preparado localmente.\nPara publicarlo manualmente ejecuta:\n${pc.dim(`  git push origin ${currentBranch} --follow-tags`)}`
        );
    }
}

main().catch((err) => {
    log.error(`Error inesperado: ${err.message}`);
    process.exit(1);
});
