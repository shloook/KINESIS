import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const outDir = path.resolve('build/bin');
const outPath = path.join(outDir, 'kinesis-speech');
const helperAppDir = path.join(outDir, 'KinesisSpeechHelper.app');
const helperMacOSDir = path.join(helperAppDir, 'Contents', 'MacOS');
const helperAppBin = path.join(helperMacOSDir, 'kinesis-speech');
const helperAppPlist = path.join(helperAppDir, 'Contents', 'Info.plist');
const srcPath = path.resolve('native/macos/kinesis-speech.swift');
const plistPath = path.resolve('native/macos/kinesis-speech.Info.plist');
const cacheDir = path.join(os.tmpdir(), 'kinesis-swift-module-cache');
const forceRebuild = process.argv.includes('--force');

if (process.platform !== 'darwin') {
  console.log('Skipping macOS Speech helper build on', process.platform);
  process.exit(0);
}

if (!fs.existsSync(srcPath)) {
  console.warn('Swift speech helper source missing:', srcPath);
  process.exit(0);
}

fs.mkdirSync(outDir, { recursive: true });
const newestInputMs = Math.max(
  fs.statSync(srcPath).mtimeMs,
  fs.existsSync(plistPath) ? fs.statSync(plistPath).mtimeMs : 0
);
if (
  !forceRebuild &&
  fs.existsSync(outPath) &&
  fs.existsSync(helperAppBin) &&
  fs.statSync(outPath).mtimeMs >= newestInputMs &&
  fs.statSync(helperAppBin).mtimeMs >= newestInputMs
) {
  fs.chmodSync(outPath, 0o755);
  fs.chmodSync(helperAppBin, 0o755);
  console.log('macOS speech helper is up to date:', outPath);
  process.exit(0);
}

fs.mkdirSync(cacheDir, { recursive: true });
const swiftArgs = ['-O', '-module-cache-path', cacheDir, srcPath, '-o', outPath];
if (fs.existsSync(plistPath)) {
  swiftArgs.push(
    '-Xlinker',
    '-sectcreate',
    '-Xlinker',
    '__TEXT',
    '-Xlinker',
    '__info_plist',
    '-Xlinker',
    plistPath
  );
}

try {
  execFileSync('swiftc', swiftArgs, {
    stdio: 'inherit',
    env: { ...process.env, CLANG_MODULE_CACHE_PATH: cacheDir },
  });
  fs.chmodSync(outPath, 0o755);

  // Also package a proper LSUIElement helper .app bundle so macOS LaunchServices/TCC can inspect Info.plist.
  fs.rmSync(helperAppDir, { recursive: true, force: true });
  fs.mkdirSync(helperMacOSDir, { recursive: true });
  fs.copyFileSync(outPath, helperAppBin);
  fs.chmodSync(helperAppBin, 0o755);
  if (fs.existsSync(plistPath)) {
    fs.copyFileSync(plistPath, helperAppPlist);
  }

  for (const target of [outPath, helperAppDir]) {
    try {
      execFileSync('/usr/bin/xattr', ['-cr', target], { stdio: 'ignore' });
    } catch {
      // ignore if xattr unavailable
    }
    execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', target], {
      stdio: 'inherit',
    });
  }
  console.log('Built, stripped xattrs & ad-hoc signed kinesis-speech + KinesisSpeechHelper.app');
} catch (err) {
  console.warn(
    'Could not compile macOS speech helper (voice transcription fallback unavailable):',
    err instanceof Error ? err.message : String(err)
  );
}
