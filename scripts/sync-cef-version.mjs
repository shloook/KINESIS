import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const releaseWorkflowPath = path.join(rootDir, '.github', 'workflows', 'release.yml');
const gitmodulesPath = path.join(rootDir, '.gitmodules');

const REQUIRED_PLATFORMS = [
  'macosarm64',
  'macosx64',
  'windows64',
  'windowsarm64',
  'linux64',
  'linuxarm64',
];

const shouldWrite = process.argv.includes('--write');
const checkSubmodules = process.argv.includes('--submodules');

function readCurrentCefVersion() {
  const yml = fs.readFileSync(releaseWorkflowPath, 'utf8');
  const match = yml.match(/^\s*CEF_VERSION:\s*"([^"]+)"/m);
  if (!match) {
    throw new Error('Could not locate CEF_VERSION in .github/workflows/release.yml');
  }
  return { yml, version: match[1] };
}

function findLatestStableCrossPlatformCef(indexData) {
  const perPlatformVersions = new Map();
  for (const plat of REQUIRED_PLATFORMS) {
    const platEntry = indexData[plat];
    if (!platEntry || !Array.isArray(platEntry.versions)) {
      throw new Error(`Missing platform "${plat}" in CEF build index.`);
    }
    const stableMinimal = platEntry.versions
      .filter(
        (v) =>
          v &&
          v.channel === 'stable' &&
          typeof v.cef_version === 'string' &&
          Array.isArray(v.files) &&
          v.files.some((f) => f.type === 'minimal')
      )
      .map((v) => v.cef_version);
    perPlatformVersions.set(plat, new Set(stableMinimal));
  }

  // Pick the newest stable macosarm64 version that exists as minimal on all 6 target platforms.
  const ordered = indexData.macosarm64.versions
    .filter((v) => v && v.channel === 'stable' && typeof v.cef_version === 'string')
    .map((v) => v.cef_version);

  for (const candidate of ordered) {
    const availableEverywhere = REQUIRED_PLATFORMS.every((plat) =>
      perPlatformVersions.get(plat).has(candidate)
    );
    if (availableEverywhere) return candidate;
  }
  throw new Error('No stable CEF minimal version available across all 6 target platforms.');
}

function syncSubmodulesIfPresent() {
  if (!fs.existsSync(gitmodulesPath)) {
    console.log('No .gitmodules present; skipping submodule sync (using pinned CEF_VERSION distribution).');
    return [];
  }
  const raw = fs.readFileSync(gitmodulesPath, 'utf8');
  const paths = [...raw.matchAll(/^\s*path\s*=\s*(.+)$/gm)].map((m) =>
    path.normalize(m[1].trim())
  );
  const targets = paths.filter((p) => /chromium|depot_tools|cef/i.test(p));
  if (targets.length === 0) {
    console.log('No Chromium/depot_tools/CEF submodules listed in .gitmodules.');
    return [];
  }
  if (!shouldWrite) {
    console.log(`Dry run — would update submodules: ${targets.join(', ')}`);
    return targets;
  }
  for (const subPath of targets) {
    execFileSync('git', ['submodule', 'update', '--init', '--remote', '--merge', subPath], {
      cwd: rootDir,
      stdio: 'inherit',
    });
  }
  return targets;
}

async function main() {
  const { yml, version: currentVersion } = readCurrentCefVersion();
  console.log(`Current pinned CEF_VERSION: ${currentVersion}`);

  if (checkSubmodules) {
    syncSubmodulesIfPresent();
  }

  const indexUrl = 'https://cef-builds.spotifycdn.com/index.json';
  const res = await fetch(indexUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch CEF index (${res.status} ${res.statusText})`);
  }
  const indexData = await res.json();
  const latestVersion = findLatestStableCrossPlatformCef(indexData);
  console.log(`Latest cross-platform stable CEF_VERSION: ${latestVersion}`);

  if (latestVersion === currentVersion) {
    console.log('CEF_VERSION is already up to date across all 6 platforms.');
    return;
  }

  if (!shouldWrite) {
    console.log(`Update available: ${currentVersion} -> ${latestVersion} (run with --write to apply).`);
    return;
  }

  const updated = yml.replace(
    /^(\s*CEF_VERSION:\s*)"[^"]+"/m,
    `$1"${latestVersion}"`
  );
  fs.writeFileSync(releaseWorkflowPath, updated, 'utf8');
  console.log(`Updated .github/workflows/release.yml to CEF_VERSION="${latestVersion}".`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
