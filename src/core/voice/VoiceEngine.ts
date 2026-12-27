import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { VoiceTranscribeResult } from '@shared/ipc';

export type { VoiceTranscribeResult };

const MAX_WAV_BYTES = 15 * 1024 * 1024; // 15 MB (~8 min of 16kHz mono PCM)

export interface ExecCommandOutcome {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: string | null;
  killed: boolean;
  errorCode?: string;
  errorMessage?: string;
}

export interface CrashReportInfo {
  path: string;
  summary?: string;
}

export interface VoiceLogEvent {
  level: 'info' | 'warn' | 'error';
  action:
    | 'voice.startup'
    | 'voice.permission'
    | 'voice.spawn'
    | 'voice.timeout'
    | 'voice.fallback'
    | 'voice.success'
    | 'voice.error';
  message: string;
  meta?: Record<string, unknown>;
}

export interface VoiceEngineOptions {
  resourcesPath?: string;
  onLog?: (event: VoiceLogEvent) => void;
  /** Optional in-process macOS SFSpeechRecognizer callback owned directly by the host app (Kinesis.app). */
  nativeMacTranscriber?: (wavPath: string, locale: string) => Promise<VoiceTranscribeResult>;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Parses an Apple `.ips` crash report (JSON header line + JSON payload body) and
 * extracts a compact termination/exception summary (e.g. TCC privacy violation details).
 */
export function parseIpsCrashSummary(rawContent: string): string | undefined {
  const trimmed = rawContent.trim();
  if (!trimmed) return undefined;

  let payloadText = trimmed;
  const firstNewline = trimmed.indexOf('\n');
  if (firstNewline !== -1) {
    const firstLine = trimmed.slice(0, firstNewline).trim();
    if (firstLine.startsWith('{') && firstLine.endsWith('}')) {
      payloadText = trimmed.slice(firstNewline + 1).trim();
    }
  }

  try {
    const parsed = JSON.parse(payloadText) as {
      termination?: { namespace?: string; details?: string[]; indicator?: string };
      exception?: { type?: string; subtype?: string; signal?: string };
    };
    const parts: string[] = [];
    if (parsed.termination?.namespace) {
      parts.push(parsed.termination.namespace);
    }
    if (Array.isArray(parsed.termination?.details) && parsed.termination.details.length > 0) {
      parts.push(parsed.termination.details.join(' '));
    } else if (parsed.termination?.indicator) {
      parts.push(parsed.termination.indicator);
    } else if (parsed.exception?.subtype) {
      parts.push(parsed.exception.subtype);
    } else if (parsed.exception?.type) {
      parts.push(parsed.exception.type);
    }
    if (parts.length === 0) return undefined;
    return parts.join(': ').slice(0, 260);
  } catch {
    return undefined;
  }
}

/**
 * Looks up the newest `kinesis-speech*.ips` (or `.crash`) diagnostic report in
 * `~/Library/Logs/DiagnosticReports` without throwing on sandbox/permission errors.
 */
export function findLatestSpeechCrashReport(options?: {
  reportsDir?: string;
  startedAtMs?: number;
  maxAgeMs?: number;
}): CrashReportInfo | null {
  const reportsDir =
    options?.reportsDir ?? path.join(os.homedir(), 'Library', 'Logs', 'DiagnosticReports');
  const maxAgeMs = options?.maxAgeMs ?? 10 * 60 * 1000;
  const minMtimeMs =
    options?.startedAtMs !== undefined
      ? options.startedAtMs - 2000
      : Date.now() - maxAgeMs;

  let entries: string[];
  try {
    entries = fs.readdirSync(reportsDir);
  } catch {
    return null;
  }

  const candidates: Array<{ filePath: string; mtimeMs: number }> = [];
  for (const name of entries) {
    if (!name.startsWith('kinesis-speech') || (!name.endsWith('.ips') && !name.endsWith('.crash'))) {
      continue;
    }
    const filePath = path.join(reportsDir, name);
    try {
      const stat = fs.statSync(filePath);
      if (stat.isFile() && stat.mtimeMs >= minMtimeMs) {
        candidates.push({ filePath, mtimeMs: stat.mtimeMs });
      }
    } catch {
      // ignore unreadable entry
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const newest = candidates[0];

  let summary: string | undefined;
  try {
    const fd = fs.openSync(newest.filePath, 'r');
    try {
      const buf = Buffer.alloc(65536);
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
      if (bytesRead > 0) {
        summary = parseIpsCrashSummary(buf.subarray(0, bytesRead).toString('utf8'));
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    summary = undefined;
  }

  return { path: newest.filePath, summary };
}

/**
 * Spawns a helper command and captures stdout, stderr, exit code, signal, and
 * spawn error codes (`ENOENT`, `EACCES`, etc.) without collapsing to "Command failed: <cmd>".
 */
export function runHelperCommand(
  bin: string,
  args: string[],
  timeoutMs = 24000
): Promise<ExecCommandOutcome> {
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout, stderr) => {
        const out = String(stdout ?? '');
        const errText = String(stderr ?? '');
        if (!err) {
          resolve({ stdout: out, stderr: errText, exitCode: 0, signal: null, killed: false });
          return;
        }
        const e = err as NodeJS.ErrnoException & {
          code?: string | number;
          signal?: NodeJS.Signals | null;
          killed?: boolean;
        };
        const errorCode = typeof e.code === 'string' ? e.code : undefined;
        const exitCode = typeof e.code === 'number' ? e.code : null;
        resolve({
          stdout: out,
          stderr: errText.trim(),
          exitCode,
          signal: e.signal ?? null,
          killed: Boolean(e.killed),
          errorCode,
          errorMessage: e.message,
        });
      }
    );
  });
}

export function formatHelperFailure(
  binName: string,
  outcome: ExecCommandOutcome,
  crashReport?: CrashReportInfo | null
): VoiceTranscribeResult {
  const stderrSnippet = (outcome.stderr || crashReport?.summary || '').slice(0, 320) || undefined;
  const crashLogPath = crashReport?.path;

  if (outcome.errorCode === 'ENOENT') {
    return {
      ok: false,
      code: 'ENOENT',
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      stderr: stderrSnippet,
      crashLogPath,
      fallbackAllowed: true,
      error: `Speech helper "${binName}" is missing (ENOENT). Rebuild the app or check System Settings → Privacy & Security → Microphone & Speech Recognition.`,
    };
  }
  if (outcome.errorCode === 'EACCES') {
    return {
      ok: false,
      code: 'EACCES',
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      stderr: stderrSnippet,
      crashLogPath,
      fallbackAllowed: true,
      error: `Speech helper "${binName}" is not executable (EACCES). Ensure mode 0755 is preserved in the packaged bundle.`,
    };
  }
  if (outcome.killed && outcome.signal === 'SIGTERM') {
    return {
      ok: false,
      code: 'TIMEOUT',
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      stderr: stderrSnippet,
      crashLogPath,
      fallbackAllowed: true,
      error: `Speech recognition timed out. Speak closer to the mic or verify Microphone & Speech Recognition permissions.`,
    };
  }
  if (outcome.signal) {
    const isMacTccAbort = outcome.signal === 'SIGABRT' && process.platform === 'darwin';
    const detailText = outcome.stderr ? ` (${outcome.stderr.slice(0, 200)})` : '';
    const tccHint = isMacTccAbort
      ? ' macOS TCC may abort child helpers when Kinesis is launched from an IDE/terminal without NSSpeechRecognitionUsageDescription. Launch Kinesis.app directly from Finder, check System Settings → Privacy & Security → Speech Recognition, or install local Whisper.'
      : '';
    return {
      ok: false,
      code: 'SIGNAL',
      exitCode: outcome.exitCode,
      signal: outcome.signal,
      stderr: stderrSnippet,
      crashLogPath,
      fallbackAllowed: true,
      error: `Speech helper terminated by ${outcome.signal}${detailText}.${tccHint}`,
    };
  }
  const detail = stderrSnippet || `exit code ${outcome.exitCode ?? 'unknown'}`;
  return {
    ok: false,
    code: 'EXIT',
    exitCode: outcome.exitCode,
    signal: outcome.signal,
    stderr: stderrSnippet,
    crashLogPath,
    fallbackAllowed: true,
    error: `Speech helper failed (${detail}). Verify Microphone & Speech Recognition permissions.`,
  };
}

export function resolveMacSpeechHelper(options?: {
  resourcesPath?: string;
  envPath?: string;
  baseDir?: string;
  cwd?: string;
}): { path: string | null; reason?: 'ENOENT' | 'EACCES'; searchedPaths: string[] } {
  const procResources =
    options?.resourcesPath ??
    process.env.KINESIS_RESOURCES_PATH ??
    (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const envOverride = options?.envPath ?? process.env.KINESIS_SPEECH_HELPER_PATH;
  const baseDir = options?.baseDir ?? __dirname;
  const cwd = options?.cwd ?? process.cwd();

  const rawCandidates = [
    envOverride ?? '',
    procResources
      ? path.join(procResources, 'bin', 'KinesisSpeechHelper.app', 'Contents', 'MacOS', 'kinesis-speech')
      : '',
    procResources ? path.join(procResources, 'bin', 'kinesis-speech') : '',
    path.resolve(baseDir, '../bin/KinesisSpeechHelper.app/Contents/MacOS/kinesis-speech'),
    path.resolve(baseDir, '../bin/kinesis-speech'),
    path.resolve(baseDir, '../build/bin/KinesisSpeechHelper.app/Contents/MacOS/kinesis-speech'),
    path.resolve(baseDir, '../build/bin/kinesis-speech'),
    path.resolve(baseDir, '../../build/bin/KinesisSpeechHelper.app/Contents/MacOS/kinesis-speech'),
    path.resolve(baseDir, '../../build/bin/kinesis-speech'),
    path.resolve(cwd, 'build/bin/KinesisSpeechHelper.app/Contents/MacOS/kinesis-speech'),
    path.resolve(cwd, 'build/bin/kinesis-speech'),
  ].filter(Boolean);

  const searchedPaths = Array.from(new Set(rawCandidates));
  let foundNonExecutable = false;
  for (const p of searchedPaths) {
    if (!fs.existsSync(p)) continue;
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return { path: p, searchedPaths };
    } catch {
      foundNonExecutable = true;
    }
  }
  return { path: null, reason: foundNonExecutable ? 'EACCES' : 'ENOENT', searchedPaths };
}

function findMacSpeechHelper(resourcesPath?: string): {
  path: string | null;
  reason?: 'ENOENT' | 'EACCES';
  searchedPaths: string[];
} {
  return resolveMacSpeechHelper({ resourcesPath });
}

async function tryLocalWhisperFallback(tmpPath: string): Promise<string | null> {
  const whisperBins =
    process.platform === 'darwin'
      ? [
          'whisper',
          '/opt/homebrew/bin/whisper',
          '/usr/local/bin/whisper',
        ]
      : ['whisper-cli', 'whisper'];

  for (const bin of whisperBins) {
    const out = await runHelperCommand(bin, [tmpPath, '--output_format', 'txt'], 26000);
    if (!out.errorCode && !out.signal && out.exitCode === 0) {
      const text = out.stdout.trim();
      if (text) return text;
    }
  }
  return null;
}

/**
 * Cross-platform on-device speech-to-text engine.
 * - macOS: bundled KinesisSpeechHelper.app / Swift SFSpeechRecognizer helper (pre-flight --check,
 *   ad-hoc signed, 0755) with local Whisper fallback and DiagnosticReports crash log lookup
 * - Windows: built-in System.Speech.Recognition.SpeechRecognitionEngine via PowerShell
 * - Linux: locally installed whisper-cli / whisper if available
 * Temporary WAV files are written with mode 0600 and deleted immediately in `finally`.
 */
export class VoiceEngine {
  private readonly resourcesPath?: string;
  private readonly onLog?: (event: VoiceLogEvent) => void;
  private readonly nativeMacTranscriber?: (wavPath: string, locale: string) => Promise<VoiceTranscribeResult>;
  private nativeSpeechAuth: string | null = null;
  private nativeMicAuth: string | null = null;

  constructor(options?: VoiceEngineOptions) {
    this.resourcesPath = options?.resourcesPath;
    this.onLog = options?.onLog;
    this.nativeMacTranscriber = options?.nativeMacTranscriber;
  }

  private emitLog(event: VoiceLogEvent): void {
    const tag = `[VoiceEngine:${event.action}]`;
    if (event.level === 'error') console.error(tag, event.message, event.meta ?? '');
    else if (event.level === 'warn') console.warn(tag, event.message, event.meta ?? '');
    else console.log(tag, event.message, event.meta ?? '');
    this.onLog?.(event);
  }

  setNativePermissionStatus(status: { micAuth?: string; speechAuth?: string }): void {
    if (status.micAuth) this.nativeMicAuth = status.micAuth;
    if (status.speechAuth) this.nativeSpeechAuth = status.speechAuth;
    this.emitLog({
      level: status.micAuth === 'denied' || status.speechAuth === 'denied' ? 'warn' : 'info',
      action: 'voice.permission',
      message: `Native media status — mic=${this.nativeMicAuth ?? 'unknown'}, speech=${this.nativeSpeechAuth ?? 'unknown'}`,
      meta: { micAuth: this.nativeMicAuth, speechAuth: this.nativeSpeechAuth },
    });
  }

  async probeStartupStatus(): Promise<{
    helperPath: string | null;
    reason?: string;
    speechAuth?: string | null;
    micAuth?: string | null;
  }> {
    if (process.platform !== 'darwin') {
      this.emitLog({
        level: 'info',
        action: 'voice.startup',
        message: `Voice backend initialized for ${process.platform}.`,
        meta: { platform: process.platform },
      });
      return { helperPath: null };
    }

    if (this.nativeMacTranscriber) {
      this.emitLog({
        level:
          this.nativeSpeechAuth === 'denied' || this.nativeSpeechAuth === 'restricted'
            ? 'warn'
            : 'info',
        action: 'voice.startup',
        message: `In-process macOS SFSpeechRecognizer active (speech=${this.nativeSpeechAuth ?? 'unknown'}, mic=${this.nativeMicAuth ?? 'unknown'}).`,
        meta: { backend: 'in-process-speech', speechAuth: this.nativeSpeechAuth, micAuth: this.nativeMicAuth },
      });
      return { helperPath: 'in-process:SFSpeechRecognizer', speechAuth: this.nativeSpeechAuth, micAuth: this.nativeMicAuth };
    }

    const helper = findMacSpeechHelper(this.resourcesPath);
    if (!helper.path) {
      this.emitLog({
        level: 'error',
        action: 'voice.startup',
        message:
          helper.reason === 'EACCES'
            ? 'Speech helper found without execute permission (expected 0755).'
            : `Speech helper missing (searched ${helper.searchedPaths.length} paths).`,
        meta: { reason: helper.reason, searchedPaths: helper.searchedPaths },
      });
      return { helperPath: null, reason: helper.reason };
    }

    let speechAuth: string | null = this.nativeSpeechAuth;
    const checkOutcome = await runHelperCommand(helper.path, ['--check'], 4000);
    if (!checkOutcome.errorCode && !checkOutcome.signal && checkOutcome.exitCode === 0) {
      try {
        const parsed = JSON.parse(checkOutcome.stdout.trim().split('\n').pop() ?? '') as {
          status?: string;
        };
        if (parsed.status) speechAuth = parsed.status;
      } catch {
        // leave previous status
      }
    } else {
      this.emitLog({
        level: 'warn',
        action: 'voice.startup',
        message: `Speech helper pre-flight failed (${checkOutcome.errorCode || checkOutcome.signal || `exit=${checkOutcome.exitCode}`}).`,
        meta: { helperPath: helper.path, stderr: checkOutcome.stderr, exitCode: checkOutcome.exitCode, signal: checkOutcome.signal },
      });
    }

    this.emitLog({
      level: speechAuth === 'denied' || speechAuth === 'restricted' ? 'warn' : 'info',
      action: 'voice.startup',
      message: `Speech helper ready at ${helper.path} (speech=${speechAuth ?? 'unknown'}, mic=${this.nativeMicAuth ?? 'unknown'}).`,
      meta: { helperPath: helper.path, speechAuth, micAuth: this.nativeMicAuth },
    });
    return { helperPath: helper.path, speechAuth, micAuth: this.nativeMicAuth };
  }

  async transcribeWav(wavBytes: Uint8Array, locale?: string): Promise<VoiceTranscribeResult> {
    if (!wavBytes || wavBytes.byteLength < 44) {
      this.emitLog({
        level: 'warn',
        action: 'voice.error',
        message: 'Recorded audio clip was empty (<44 bytes).',
      });
      return {
        ok: false,
        code: 'INVALID_AUDIO',
        error: 'Recorded audio clip was empty. Try speaking closer to the mic.',
      };
    }
    if (wavBytes.byteLength > MAX_WAV_BYTES) {
      this.emitLog({
        level: 'warn',
        action: 'voice.error',
        message: `Voice clip exceeded max size (${wavBytes.byteLength} bytes).`,
      });
      return {
        ok: false,
        code: 'INVALID_AUDIO',
        error: 'Voice clip exceeded maximum duration.',
      };
    }

    const tmpPath = path.join(os.tmpdir(), `kinesis-voice-${crypto.randomUUID()}.wav`);
    const safeLocale =
      typeof locale === 'string' && /^[a-z]{2,3}(-[A-Z0-9]{2,4})?$/.test(locale)
        ? locale
        : 'en-US';

    try {
      fs.writeFileSync(
        tmpPath,
        Buffer.from(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength),
        { mode: 0o600 }
      );

      if (process.platform === 'darwin') {
        if (this.nativeMacTranscriber) {
          this.emitLog({
            level: 'info',
            action: 'voice.spawn',
            message: `Transcribing in-process via Kinesis.app SFSpeechRecognizer (${safeLocale}).`,
            meta: { locale: safeLocale, wavBytes: wavBytes.byteLength },
          });
          const nativeRes = await this.nativeMacTranscriber(tmpPath, safeLocale);
          if (nativeRes.ok && nativeRes.text) {
            this.emitLog({
              level: 'info',
              action: 'voice.success',
              message: `Transcribed ${nativeRes.text.length} chars via Kinesis.app (${safeLocale}).`,
            });
            return nativeRes;
          }
          if (nativeRes.code === 'NOT_ALLOWED') {
            const whisperText = await tryLocalWhisperFallback(tmpPath);
            if (whisperText) {
              this.emitLog({ level: 'info', action: 'voice.fallback', message: 'Transcribed via local Whisper fallback (Speech Recognition denied).' });
              return { ok: true, text: whisperText };
            }
            this.emitLog({
              level: 'info',
              action: 'voice.permission',
              message: 'Speech recognition permission is required.',
            });
            return { ...nativeRes, fallbackAllowed: true };
          }
          if (nativeRes.code === 'INVALID_AUDIO') {
            this.emitLog({
              level: 'warn',
              action: 'voice.error',
              message: nativeRes.error || 'Recorded audio clip was invalid.',
            });
            return nativeRes;
          }
          this.emitLog({
            level: 'info',
            action: 'voice.fallback',
            message: 'Local speech recognition unavailable; switching to fallback.',
          });
          const whisperFirst = await tryLocalWhisperFallback(tmpPath);
          if (whisperFirst) {
            this.emitLog({ level: 'info', action: 'voice.fallback', message: 'Transcribed via local Whisper fallback.' });
            return { ok: true, text: whisperFirst };
          }
          if (nativeRes.code === 'EXIT' || nativeRes.code === 'TIMEOUT') {
            return { ...nativeRes, fallbackAllowed: true };
          }
        }

        const helper = findMacSpeechHelper(this.resourcesPath);
        if (!helper.path) {
          const whisperText = await tryLocalWhisperFallback(tmpPath);
          if (whisperText) {
            this.emitLog({ level: 'info', action: 'voice.fallback', message: 'Transcribed via local Whisper fallback (helper missing).' });
            return { ok: true, text: whisperText };
          }

          const fakeCode = helper.reason ?? 'ENOENT';
          const res = formatHelperFailure('kinesis-speech', {
            stdout: '',
            stderr:
              fakeCode === 'EACCES'
                ? 'Helper exists but lacks execute permission (0755).'
                : `Binary missing across ${helper.searchedPaths.length} resolved paths.`,
            exitCode: null,
            signal: null,
            killed: false,
            errorCode: fakeCode,
          });
          this.emitLog({
            level: 'info',
            action: 'voice.fallback',
            message: 'Local speech helper unavailable; switching to fallback.',
          });
          return res;
        }

        // Pre-flight authorization check does NOT trigger TCC aborts on macOS.
        let authStatus: 'authorized' | 'denied' | 'restricted' | 'notDetermined' | null = null;
        const checkOutcome = await runHelperCommand(helper.path, ['--check'], 4000);
        if (!checkOutcome.errorCode && !checkOutcome.signal && checkOutcome.exitCode === 0) {
          try {
            const parsed = JSON.parse(checkOutcome.stdout.trim().split('\n').pop() ?? '') as {
              ok?: boolean;
              status?: string;
            };
            if (
              parsed.status === 'authorized' ||
              parsed.status === 'denied' ||
              parsed.status === 'restricted' ||
              parsed.status === 'notDetermined'
            ) {
              authStatus = parsed.status;
            }
          } catch {
            authStatus = null;
          }
        }

        if (authStatus === 'denied' || authStatus === 'restricted') {
          const whisperText = await tryLocalWhisperFallback(tmpPath);
          if (whisperText) {
            this.emitLog({ level: 'info', action: 'voice.fallback', message: 'Transcribed via local Whisper fallback (Speech Recognition denied).' });
            return { ok: true, text: whisperText };
          }
          const msg =
            'Speech recognition permission is denied in macOS. Enable System Settings → Privacy & Security → Speech Recognition (or install local Whisper).';
          this.emitLog({
            level: 'warn',
            action: 'voice.permission',
            message: msg,
            meta: { authStatus, helperPath: helper.path },
          });
          return {
            ok: false,
            code: 'NOT_ALLOWED',
            fallbackAllowed: true,
            error: msg,
          };
        }

        // Only suppress the macOS Speech TCC prompt when explicitly requested (e.g. headless tests).
        // Checking parent PID would falsely suppress prompts when spawned by Kinesis.app!
        const suppressPrompt = process.env.KINESIS_NO_TCC_PROMPT === '1';
        const helperArgs =
          authStatus === 'notDetermined' && suppressPrompt
            ? [tmpPath, safeLocale, '--no-prompt']
            : [tmpPath, safeLocale];

        this.emitLog({
          level: 'info',
          action: 'voice.spawn',
          message: `Running ${path.basename(helper.path)} (${safeLocale}, auth=${authStatus ?? 'unknown'}).`,
          meta: { helperPath: helper.path, locale: safeLocale, authStatus, wavBytes: wavBytes.byteLength },
        });

        const startedAtMs = Date.now();
        const outcome = await runHelperCommand(helper.path, helperArgs, 7500);
        if (outcome.errorCode || outcome.signal || (outcome.exitCode !== null && outcome.exitCode !== 0)) {
          let crashReport: CrashReportInfo | null = null;
          if (outcome.signal) {
            await sleepMs(200);
            crashReport = findLatestSpeechCrashReport({ startedAtMs });
            if (!crashReport) {
              await sleepMs(350);
              crashReport = findLatestSpeechCrashReport({ startedAtMs });
            }
            if (!crashReport) {
              crashReport = findLatestSpeechCrashReport({ maxAgeMs: 10 * 60 * 1000 });
            }
          }

          const whisperText = await tryLocalWhisperFallback(tmpPath);
          if (whisperText) {
            this.emitLog({ level: 'info', action: 'voice.fallback', message: 'Transcribed via local Whisper fallback after helper failure.' });
            return { ok: true, text: whisperText };
          }

          const res = formatHelperFailure('kinesis-speech', outcome, crashReport);
          this.emitLog({
            level: 'info',
            action: 'voice.fallback',
            message: 'Local speech helper unavailable; switching to fallback.',
          });
          return res;
        }

        const line = outcome.stdout.trim().split('\n').pop() ?? '';
        try {
          const parsed = JSON.parse(line) as VoiceTranscribeResult;
          if (parsed.ok && parsed.text) {
            this.emitLog({
              level: 'info',
              action: 'voice.success',
              message: `Transcribed ${parsed.text.length} chars on-device (${safeLocale}).`,
            });
          }
          if (!parsed.ok && (parsed.code === ('not-allowed' as unknown) || parsed.code === 'NOT_ALLOWED')) {
            const whisperText = await tryLocalWhisperFallback(tmpPath);
            if (whisperText) {
              this.emitLog({ level: 'info', action: 'voice.fallback', message: 'Transcribed via local Whisper fallback.' });
              return { ok: true, text: whisperText };
            }
            this.emitLog({
              level: 'warn',
              action: 'voice.permission',
              message: parsed.error || 'Speech recognition permission denied.',
            });
            return {
              ...parsed,
              code: 'NOT_ALLOWED',
              fallbackAllowed: true,
              stderr: outcome.stderr || undefined,
            };
          }
          return {
            ...parsed,
            stderr: outcome.stderr || parsed.stderr,
          };
        } catch {
          const whisperText = await tryLocalWhisperFallback(tmpPath);
          if (whisperText) return { ok: true, text: whisperText };
          this.emitLog({
            level: 'info',
            action: 'voice.fallback',
            message: 'Local speech recognition unavailable; switching to fallback.',
          });
          return {
            ok: false,
            code: 'EXIT',
            exitCode: outcome.exitCode,
            signal: outcome.signal,
            stderr: (outcome.stderr || outcome.stdout).slice(0, 320) || undefined,
            fallbackAllowed: true,
            error: 'Speech helper returned an unreadable response. Check Microphone & Speech Recognition permissions.',
          };
        }
      }

      if (process.platform === 'win32') {
        const psScript = [
          'Add-Type -AssemblyName System.Speech;',
          '$r = New-Object System.Speech.Recognition.SpeechRecognitionEngine;',
          '$r.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar));',
          `$r.SetInputToWaveFile('${tmpPath.replace(/'/g, "''")}');`,
          '$res = $r.Recognize();',
          'if ($res) { $res.Text } else { "" }',
        ].join(' ');
        const outcome = await runHelperCommand(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', psScript],
          22000
        );
        if (outcome.errorCode || outcome.signal || (outcome.exitCode !== null && outcome.exitCode !== 0)) {
          return formatHelperFailure('powershell.exe', outcome);
        }
        const text = outcome.stdout.trim();
        return text
          ? { ok: true, text }
          : { ok: false, error: 'Didn’t catch that. Try again.', fallbackAllowed: true };
      }

      // Linux: use local whisper-cli or whisper if installed
      for (const bin of ['whisper-cli', 'whisper']) {
        const outcome = await runHelperCommand(bin, [tmpPath, '--output_format', 'txt'], 26000);
        if (!outcome.errorCode && !outcome.signal && outcome.exitCode === 0) {
          const text = outcome.stdout.trim();
          if (text) return { ok: true, text };
        } else if (outcome.errorCode !== 'ENOENT') {
          return formatHelperFailure(bin, outcome);
        }
      }

      return {
        ok: false,
        code: 'UNSUPPORTED',
        fallbackAllowed: true,
        error:
          'On Linux, install whisper or whisper-cli (with PulseAudio/PipeWire/ALSA input) for offline voice search.',
      };
    } catch (err) {
      return {
        ok: false,
        code: 'EXIT',
        fallbackAllowed: true,
        error: err instanceof Error ? err.message : 'Local speech transcription failed.',
      };
    } finally {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
    }
  }
}
