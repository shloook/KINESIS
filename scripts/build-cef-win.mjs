import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const arch = process.env.KINESIS_ARCH || (process.arch === 'arm64' ? 'arm64' : 'x64');
const distHostDir = path.join(rootDir, 'dist-host');
const cefParentDir = path.join(rootDir, 'third_party', 'cef');
const cmakeBuildDir = path.join(rootDir, 'third_party', `cef-build-win-${arch}`);
const outDir = path.join(rootDir, 'release', `chromium-win-${arch}`, 'Kinesis');
const resourcesDir = path.join(outDir, 'resources');

function findCefRoot() {
  if (process.env.CEF_ROOT && fs.existsSync(process.env.CEF_ROOT)) return process.env.CEF_ROOT;
  if (!fs.existsSync(cefParentDir)) {
    throw new Error('Missing third_party/cef directory (or CEF_ROOT env). Extract CEF Windows minimal SDK first.');
  }
  const match = fs.readdirSync(cefParentDir).find((name) => name.startsWith('cef_binary_'));
  if (!match) throw new Error('No cef_binary_* folder found in third_party/cef.');
  return path.join(cefParentDir, match);
}

const cefRoot = findCefRoot();
fs.mkdirSync(distHostDir, { recursive: true });

console.log(`1/4 Bundling core engine daemon & CEF JS bridge (Windows ${arch})...`);
await Promise.all([
  esbuild.build({
    entryPoints: [path.join(rootDir, 'src/host/engine-daemon.ts')],
    outfile: path.join(distHostDir, 'engine-daemon.cjs'),
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'cjs',
    external: ['node:sqlite', '@cliqz/adblocker'],
    alias: {
      '@shared': path.join(rootDir, 'src/shared'),
      '@core': path.join(rootDir, 'src/core'),
      '@host': path.join(rootDir, 'src/host'),
      '@engine': path.join(rootDir, 'src/engine'),
      '@main': path.join(rootDir, 'src/main'),
      '@plugins': path.join(rootDir, 'src/plugins'),
    },
    logLevel: 'info',
  }),
  esbuild.build({
    entryPoints: [path.join(rootDir, 'src/host/cef-bridge.ts')],
    outfile: path.join(distHostDir, 'cef-bridge.js'),
    bundle: true,
    platform: 'browser',
    target: 'chrome120',
    format: 'iife',
    alias: {
      '@shared': path.join(rootDir, 'src/shared'),
      '@renderer': path.join(rootDir, 'src/renderer'),
    },
    logLevel: 'info',
  }),
]);

console.log('2/4 Building native Chromium/CEF Windows host with CMake...');
fs.mkdirSync(cmakeBuildDir, { recursive: true });
const cmakeArch = arch === 'arm64' ? 'ARM64' : 'x64';
const projectArch = arch === 'arm64' ? 'arm64' : 'x86_64';
const cefRootArg = cefRoot.replace(/\\/g, '/');
execFileSync(
  'cmake',
  [
    '-S', path.join(rootDir, 'native/kinesis-cef').replace(/\\/g, '/'),
    '-B', cmakeBuildDir.replace(/\\/g, '/'),
    `-DCEF_ROOT=${cefRootArg}`,
    `-DPROJECT_ARCH=${projectArch}`,
    '-A', cmakeArch,
  ],
  { stdio: 'inherit' }
);
execFileSync(
  'cmake',
  ['--build', cmakeBuildDir, '--config', 'Release', '--parallel'],
  { stdio: 'inherit' }
);

console.log('3/4 Assembling Windows Kinesis package...');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(resourcesDir, { recursive: true });

const builtOut = path.join(cmakeBuildDir, 'out', 'Release');
const binOut = fs.existsSync(builtOut) ? builtOut : path.join(cmakeBuildDir, 'out');
for (const exe of ['Kinesis.exe', 'KinesisCefHelper.exe']) {
  const src = path.join(binOut, exe);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(outDir, exe));
}
for (const sub of ['Release', 'Resources']) {
  const src = path.join(cefRoot, sub);
  if (fs.existsSync(src)) fs.cpSync(src, outDir, { recursive: true });
}

fs.cpSync(path.join(rootDir, 'dist'), path.join(resourcesDir, 'dist'), { recursive: true });
fs.cpSync(distHostDir, path.join(resourcesDir, 'dist-host'), { recursive: true });
for (const pkg of ['@cliqz/adblocker', 'tldts-experimental']) {
  const src = path.join(rootDir, 'node_modules', ...pkg.split('/'));
  if (fs.existsSync(src)) {
    const dest = path.join(resourcesDir, 'dist-host', 'node_modules', ...pkg.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.cpSync(src, dest, { recursive: true });
  }
}
const iconSrc = path.join(rootDir, 'build', 'icon.png');
if (fs.existsSync(iconSrc)) fs.copyFileSync(iconSrc, path.join(resourcesDir, 'icon.png'));
const icoSrc = path.join(rootDir, 'build', 'icon.ico');
if (fs.existsSync(icoSrc)) fs.copyFileSync(icoSrc, path.join(resourcesDir, 'icon.ico'));

console.log('4/4 Staging optional bundled Node.js runtime...');
execFileSync(process.execPath, [path.join(rootDir, 'scripts/stage-node.mjs'), path.join(resourcesDir, 'bin'), 'win32', arch], {
  stdio: 'inherit',
});
console.log(`Built Windows Chromium/CEF package: ${outDir}`);
