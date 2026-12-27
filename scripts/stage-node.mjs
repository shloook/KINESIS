import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

/**
 * Stages a pinned Node.js binary into `<destDir>/node` (or `node.exe`) so packaged
 * Kinesis builds run on end-user machines without requiring a system Node install.
 *
 * Usage:
 *   node scripts/stage-node.mjs <destDir> [platform] [arch]
 *
 * Priority:
 *   1. Local pre-downloaded binary at `third_party/node/<platform>-<arch>/node(.exe)`
 *   2. Explicit `KINESIS_NODE_BINARY` path
 *   3. If `KINESIS_DOWNLOAD_NODE=1`, download official Node v22 binary for target platform/arch
 */
// Node 22.16.0+ is required because earlier official binaries omit SQLITE_ENABLE_FTS5.
const DEFAULT_NODE_VERSION = process.env.KINESIS_NODE_VERSION || '22.16.0';

const [, , destDirArg, targetPlatform = process.platform, targetArch = process.arch] = process.argv;
if (!destDirArg) {
  console.error('Usage: node scripts/stage-node.mjs <destDir> [platform] [arch]');
  process.exit(1);
}

const destDir = path.resolve(destDirArg);
const isWin = targetPlatform === 'win32' || targetPlatform === 'win';
const normPlatform = isWin ? 'win' : targetPlatform === 'darwin' || targetPlatform === 'mac' ? 'darwin' : 'linux';
const exeName = isWin ? 'node.exe' : 'node';
const destBin = path.join(destDir, exeName);

fs.mkdirSync(destDir, { recursive: true });

function copyExecutable(src) {
  fs.copyFileSync(src, destBin);
  if (!isWin) fs.chmodSync(destBin, 0o755);
  console.log(`Staged Node binary: ${src} -> ${destBin}`);
}

const envBin = process.env.KINESIS_NODE_BINARY;
if (envBin && fs.existsSync(envBin)) {
  copyExecutable(envBin);
  process.exit(0);
}

const localVendor = path.join(rootDir, 'third_party', 'node', `${normPlatform}-${targetArch}`, exeName);
if (fs.existsSync(localVendor)) {
  copyExecutable(localVendor);
  process.exit(0);
}

if (process.env.KINESIS_DOWNLOAD_NODE === '1') {
  const archiveExt = isWin ? 'zip' : 'tar.xz';
  const slug = `node-v${DEFAULT_NODE_VERSION}-${normPlatform}-${targetArch}`;
  const url = `https://nodejs.org/dist/v${DEFAULT_NODE_VERSION}/${slug}.${archiveExt}`;
  const tmpDir = path.join(rootDir, 'third_party', 'node-tmp');
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  const archivePath = path.join(tmpDir, `${slug}.${archiveExt}`);
  console.log(`Downloading ${url}...`);
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Failed downloading Node runtime: ${resp.status} ${resp.statusText}`);
  fs.writeFileSync(archivePath, Buffer.from(await resp.arrayBuffer()));
  if (isWin) {
    execFileSync('powershell', [
      '-NoProfile',
      '-Command',
      `Expand-Archive -Path '${archivePath}' -DestinationPath '${tmpDir}' -Force`,
    ], { stdio: 'inherit' });
    copyExecutable(path.join(tmpDir, slug, 'node.exe'));
  } else {
    execFileSync('tar', ['-xf', archivePath, '-C', tmpDir], { stdio: 'inherit' });
    copyExecutable(path.join(tmpDir, slug, 'bin', 'node'));
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(0);
}

console.log(
  `[stage-node] Skipping bundled Node (set KINESIS_DOWNLOAD_NODE=1 or provide third_party/node/${normPlatform}-${targetArch}/${exeName}).`
);
