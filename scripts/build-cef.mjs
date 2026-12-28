import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const arch = process.env.KINESIS_ARCH || (process.arch === 'x64' ? 'x64' : 'arm64');
const distHostDir = path.join(rootDir, 'dist-host');
const cefParentDir = path.join(rootDir, 'third_party', 'cef');
const cmakeBuildDir = path.join(rootDir, 'third_party', arch === 'arm64' ? 'cef-build' : `cef-build-mac-${arch}`);
const appOutDir = path.join(rootDir, 'release', `chromium-mac-${arch}`, 'Kinesis.app');
const contentsDir = path.join(appOutDir, 'Contents');
const macOSDir = path.join(contentsDir, 'MacOS');
const frameworksDir = path.join(contentsDir, 'Frameworks');
const resourcesDir = path.join(contentsDir, 'Resources');

function findCefRoot() {
  if (!fs.existsSync(cefParentDir)) {
    throw new Error('Missing third_party/cef directory. Extract CEF macOS ARM64 minimal SDK first.');
  }
  const match = fs.readdirSync(cefParentDir).find((name) => name.startsWith('cef_binary_'));
  if (!match) throw new Error('No cef_binary_* folder found in third_party/cef.');
  return path.join(cefParentDir, match);
}

const cefRoot = findCefRoot();
fs.mkdirSync(distHostDir, { recursive: true });

console.log('1/5 Bundling Electron-free core engine daemon & Chromium/CEF JS bridge...');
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

console.log('2/5 Building native Chromium/CEF C++/Obj-C++ host with CMake...');
fs.mkdirSync(cmakeBuildDir, { recursive: true });
const cmakeBin = fs.existsSync('/opt/homebrew/bin/cmake') ? '/opt/homebrew/bin/cmake' : 'cmake';
const cefRootArg = cefRoot.replace(/\\/g, '/');
const projectArch = arch === 'x64' ? 'x86_64' : 'arm64';
execFileSync(
  cmakeBin,
  [
    '-S', path.join(rootDir, 'native/kinesis-cef'),
    '-B', cmakeBuildDir,
    `-DCEF_ROOT=${cefRootArg}`,
    `-DPROJECT_ARCH=${projectArch}`,
    '-DCMAKE_BUILD_TYPE=Release',
    `-DCMAKE_OSX_ARCHITECTURES=${arch === 'x64' ? 'x86_64' : 'arm64'}`,
  ],
  { stdio: 'inherit' }
);
execFileSync(
  cmakeBin,
  ['--build', cmakeBuildDir, '--config', 'Release', '--parallel', '8'],
  { stdio: 'inherit' }
);

console.log('3/5 Assembling Kinesis.app bundle with versioned Chromium Embedded Framework...');
fs.rmSync(appOutDir, { recursive: true, force: true });
fs.mkdirSync(macOSDir, { recursive: true });
fs.mkdirSync(frameworksDir, { recursive: true });
fs.mkdirSync(resourcesDir, { recursive: true });

// Copy main Chromium host executable
fs.copyFileSync(path.join(cmakeBuildDir, 'out', 'KinesisCef'), path.join(macOSDir, 'Kinesis'));
fs.chmodSync(path.join(macOSDir, 'Kinesis'), 0o755);

// Create versioned Chromium Embedded Framework.framework structure (Xcode 26 compatible)
const srcFramework = path.join(cefRoot, 'Release', 'Chromium Embedded Framework.framework');
const dstFramework = path.join(frameworksDir, 'Chromium Embedded Framework.framework');
const versionADir = path.join(dstFramework, 'Versions', 'A');
fs.mkdirSync(versionADir, { recursive: true });
fs.cpSync(path.join(srcFramework, 'Chromium Embedded Framework'), path.join(versionADir, 'Chromium Embedded Framework'));
fs.cpSync(path.join(srcFramework, 'Libraries'), path.join(versionADir, 'Libraries'), { recursive: true });
fs.cpSync(path.join(srcFramework, 'Resources'), path.join(versionADir, 'Resources'), { recursive: true });
fs.symlinkSync('A', path.join(dstFramework, 'Versions', 'Current'));
fs.symlinkSync('Versions/Current/Chromium Embedded Framework', path.join(dstFramework, 'Chromium Embedded Framework'));
fs.symlinkSync('Versions/Current/Libraries', path.join(dstFramework, 'Libraries'));
fs.symlinkSync('Versions/Current/Resources', path.join(dstFramework, 'Resources'));

// Build required macOS CEF Helper apps
const helperBin = path.join(cmakeBuildDir, 'out', 'KinesisCefHelper');
const helperSuffixes = ['', ' (GPU)', ' (Renderer)', ' (Plugin)', ' (Alerts)'];
const helperApps = [];
for (const suffix of helperSuffixes) {
  const helperName = `Kinesis Helper${suffix}`;
  const helperIdSlug = suffix.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'base';
  const helperApp = path.join(frameworksDir, `${helperName}.app`);
  const hContents = path.join(helperApp, 'Contents');
  const hMacOS = path.join(hContents, 'MacOS');
  fs.mkdirSync(hMacOS, { recursive: true });
  fs.copyFileSync(helperBin, path.join(hMacOS, helperName));
  fs.chmodSync(path.join(hMacOS, helperName), 0o755);
  fs.writeFileSync(
    path.join(hContents, 'PkgInfo'),
    'APPL????',
    'utf8'
  );
  fs.writeFileSync(
    path.join(hContents, 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDisplayName</key>
  <string>${helperName}</string>
  <key>CFBundleExecutable</key>
  <string>${helperName}</string>
  <key>CFBundleIdentifier</key>
  <string>dev.kinesis.browser.chromium.helper.${helperIdSlug}</string>
  <key>CFBundleName</key>
  <string>${helperName}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>2.0.0</string>
  <key>CFBundleVersion</key>
  <string>2.0.0</string>
  <key>LSUIElement</key>
  <true/>
  <key>NSMicrophoneUsageDescription</key>
  <string>Kinesis uses your microphone for voice search when you click the mic button.</string>
  <key>NSSpeechRecognitionUsageDescription</key>
  <string>Kinesis uses speech recognition to transcribe voice search queries locally.</string>
  <key>NSCameraUsageDescription</key>
  <string>Kinesis requests camera access only when a site you visit asks to use your camera.</string>
</dict>
</plist>
`,
    'utf8'
  );
  helperApps.push(helperApp);
}

console.log('4/5 Copying React UI, daemon, adblocker, speech helper & icons...');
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

const binSrc = path.join(rootDir, 'build', 'bin');
if (fs.existsSync(binSrc)) {
  const binDest = path.join(resourcesDir, 'bin');
  fs.cpSync(binSrc, binDest, { recursive: true });
  for (const rel of ['kinesis-speech', path.join('KinesisSpeechHelper.app', 'Contents', 'MacOS', 'kinesis-speech')]) {
    const target = path.join(binDest, rel);
    if (fs.existsSync(target)) fs.chmodSync(target, 0o755);
  }
}
const iconSrc = path.join(rootDir, 'build', 'icon.png');
if (fs.existsSync(iconSrc)) {
  fs.copyFileSync(iconSrc, path.join(resourcesDir, 'icon.png'));
}
const icnsSrc = path.join(rootDir, 'build', 'Kinesis.icns');
if (fs.existsSync(icnsSrc)) {
  fs.copyFileSync(icnsSrc, path.join(resourcesDir, 'Kinesis.icns'));
}

// Optional: bundle pinned Node.js binary inside Contents/Resources/bin/node
execFileSync(
  process.execPath,
  [path.join(rootDir, 'scripts/stage-node.mjs'), path.join(resourcesDir, 'bin'), 'darwin', arch],
  { stdio: 'inherit' }
);

fs.writeFileSync(path.join(contentsDir, 'PkgInfo'), 'APPL????', 'utf8');
fs.writeFileSync(
  path.join(contentsDir, 'Info.plist'),
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>Kinesis</string>
  <key>CFBundleDisplayName</key>
  <string>Kinesis</string>
  <key>CFBundleIdentifier</key>
  <string>dev.kinesis.browser.chromium</string>
  <key>CFBundleVersion</key>
  <string>2.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>2.0.0</string>
  <key>CFBundleExecutable</key>
  <string>Kinesis</string>
  <key>CFBundleIconFile</key>
  <string>Kinesis</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSAppTransportSecurity</key>
  <dict>
    <key>NSAllowsLocalNetworking</key>
    <true/>
  </dict>
  <key>NSMicrophoneUsageDescription</key>
  <string>Kinesis uses your microphone for voice search when you click the mic button.</string>
  <key>NSSpeechRecognitionUsageDescription</key>
  <string>Kinesis uses speech recognition to transcribe voice search queries locally.</string>
</dict>
</plist>
`,
  'utf8'
);

console.log('5/5 Inside-out ad-hoc signing Chromium/CEF bundle with media entitlements...');
const entitlementsPath = path.join(rootDir, 'build', 'entitlements.mac.plist');
const entArgs = fs.existsSync(entitlementsPath) ? ['--entitlements', entitlementsPath] : [];
for (const h of helperApps) {
  execFileSync('codesign', ['--force', '--sign', '-', ...entArgs, h], { stdio: 'inherit' });
}
execFileSync('codesign', ['--force', '--deep', '--sign', '-', dstFramework], { stdio: 'inherit' });
execFileSync('codesign', ['--force', '--sign', '-', ...entArgs, appOutDir], { stdio: 'inherit' });
console.log(`Built non-Electron Chromium/CEF host: ${appOutDir}`);
