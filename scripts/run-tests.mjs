import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outCore = path.join(rootDir, 'dist-host', 'core.test.cjs');
const outEngine = path.join(rootDir, 'dist-host', 'memory-graph.test.cjs');

fs.mkdirSync(path.dirname(outCore), { recursive: true });

const shared = {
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
    '@renderer': path.join(rootDir, 'src/renderer'),
  },
};

await Promise.all([
  esbuild.build({
    ...shared,
    entryPoints: [path.join(rootDir, 'src/core/__tests__/core.test.ts')],
    outfile: outCore,
  }),
  esbuild.build({
    ...shared,
    entryPoints: [path.join(rootDir, 'src/engine/__tests__/memory-graph.test.ts')],
    outfile: outEngine,
  }),
]);

const proc = spawn(process.execPath, ['--test', outCore, outEngine], { stdio: 'inherit' });
proc.on('exit', (code) => {
  process.exit(code ?? 1);
});
