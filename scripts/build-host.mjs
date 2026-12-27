import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const distHostDir = path.join(rootDir, 'dist-host');
const appOutDir = path.join(rootDir, 'release', 'native-mac-arm64', 'Kinesis.app');
const contentsDir = path.join(appOutDir, 'Contents');
const macOSDir = path.join(contentsDir, 'MacOS');
const resourcesDir = path.join(contentsDir, 'Resources');

fs.mkdirSync(distHostDir, { recursive: true });

console.log('1/4 Bundling Electron-free core engine daemon & WKWebView IPC bridge...');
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
    entryPoints: [path.join(rootDir, 'src/host/wk-bridge.ts')],
    outfile: path.join(distHostDir, 'wk-bridge.js'),
    bundle: true,
    platform: 'browser',
    target: 'safari17',
    format: 'iife',
    alias: {
      '@shared': path.join(rootDir, 'src/shared'),
      '@renderer': path.join(rootDir, 'src/renderer'),
    },
    logLevel: 'info',
  }),
]);

console.log('2/4 Assembling native macOS Kinesis.app bundle...');
fs.rmSync(appOutDir, { recursive: true, force: true });
fs.mkdirSync(macOSDir, { recursive: true });
fs.mkdirSync(resourcesDir, { recursive: true });

console.log('3/4 Compiling native Swift AppKit + WebKit host (ZERO Electron)...');
execFileSync(
  'swiftc',
  [
    '-swift-version',
    '5',
    '-O',
    '-module-cache-path',
    '/tmp/kinesis-swift-cache',
    '-framework',
    'AppKit',
    '-framework',
    'WebKit',
    '-framework',
    'CryptoKit',
    path.join(rootDir, 'native/kinesis-host/main.swift'),
    '-o',
    path.join(macOSDir, 'KinesisHost'),
  ],
  { stdio: 'inherit' }
);

// Copy built React UI (`dist/`), pure host daemon + WK bridge (`dist-host/`), and `@cliqz/adblocker`
fs.cpSync(path.join(rootDir, 'dist'), path.join(resourcesDir, 'dist'), { recursive: true });
fs.cpSync(distHostDir, path.join(resourcesDir, 'dist-host'), { recursive: true });

const adblockerSrc = path.join(rootDir, 'node_modules', '@cliqz', 'adblocker');
if (fs.existsSync(adblockerSrc)) {
  const nmDest = path.join(resourcesDir, 'dist-host', 'node_modules', '@cliqz', 'adblocker');
  fs.mkdirSync(path.dirname(nmDest), { recursive: true });
  fs.cpSync(adblockerSrc, nmDest, { recursive: true });
}
const tldtsSrc = path.join(rootDir, 'node_modules', 'tldts-experimental');
if (fs.existsSync(tldtsSrc)) {
  const nmDest = path.join(resourcesDir, 'dist-host', 'node_modules', 'tldts-experimental');
  fs.mkdirSync(path.dirname(nmDest), { recursive: true });
  fs.cpSync(tldtsSrc, nmDest, { recursive: true });
}

// Bundle macOS voice speech helper (preserving executable permissions) & app icon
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

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key>
  <string>Kinesis</string>
  <key>CFBundleDisplayName</key>
  <string>Kinesis</string>
  <key>CFBundleIdentifier</key>
  <string>dev.kinesis.browser.native</string>
  <key>CFBundleVersion</key>
  <string>2.0.0</string>
  <key>CFBundleShortVersionString</key>
  <string>2.0.0</string>
  <key>CFBundleExecutable</key>
  <string>KinesisHost</string>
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
`;
fs.writeFileSync(path.join(contentsDir, 'Info.plist'), plist, 'utf8');

console.log('4/4 Ad-hoc signing native host bundle...');
execFileSync('codesign', ['--force', '--deep', '--sign', '-', appOutDir], { stdio: 'inherit' });
console.log(`Built non-Electron native host: ${appOutDir}`);
