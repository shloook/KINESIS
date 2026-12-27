export interface SpeechAttemptResult {
  ok: boolean;
  text?: string;
  code?: string;
}

export interface SilentSpeechFallbackOptions {
  timeoutMs: number;
  runPrimary: () => Promise<SpeechAttemptResult>;
  runWebSpeechFallback: () => Promise<SpeechAttemptResult>;
  onFallbackStart?: () => void;
  logDebug?: (message: string, detail?: Record<string, unknown>) => void;
}

/**
 * Executes primary speech recognition with a strict timeout and automatically,
 * silently falls back to the native Web Speech API on timeout, empty result, or failure.
 * Technical details go strictly to `logDebug` (developer console), never to UI state.
 */
export async function runWithSilentSpeechFallback({
  timeoutMs,
  runPrimary,
  runWebSpeechFallback,
  onFallbackStart,
  logDebug = (msg, detail) => console.debug(msg, detail ?? ''),
}: SilentSpeechFallbackOptions): Promise<SpeechAttemptResult> {
  let primaryOutcome: SpeechAttemptResult;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  try {
    const timeoutPromise = new Promise<SpeechAttemptResult>((resolve) => {
      timerId = setTimeout(() => resolve({ ok: false, code: 'TIMEOUT' }), timeoutMs);
    });
    primaryOutcome = await Promise.race([runPrimary(), timeoutPromise]);
  } catch (err) {
    logDebug('[voice] primary recognition threw; switching silently to Web Speech API', {
      reason: err instanceof Error ? err.name : 'unknown',
    });
    primaryOutcome = { ok: false, code: 'ERROR' };
  } finally {
    if (timerId !== null) clearTimeout(timerId);
  }

  const primaryText = primaryOutcome.text?.trim();
  if (primaryOutcome.ok && primaryText) {
    return { ok: true, text: primaryText };
  }

  logDebug('[voice] primary recognition unavailable; switching silently to Web Speech API', {
    code: primaryOutcome.code ?? 'NO_RESULT',
  });
  onFallbackStart?.();

  try {
    const fallbackOutcome = await runWebSpeechFallback();
    const fallbackText = fallbackOutcome.text?.trim();
    if (fallbackOutcome.ok && fallbackText) {
      return { ok: true, text: fallbackText };
    }
    logDebug('[voice] web speech fallback ended without transcript', {
      code: fallbackOutcome.code ?? 'NO_RESULT',
    });
    return {
      ok: false,
      code: primaryOutcome.code === 'NOT_ALLOWED' ? 'NOT_ALLOWED' : fallbackOutcome.code ?? 'NO_RESULT',
    };
  } catch (err) {
    logDebug('[voice] web speech fallback threw', {
      reason: err instanceof Error ? err.name : 'unknown',
    });
    return {
      ok: false,
      code: primaryOutcome.code === 'NOT_ALLOWED' ? 'NOT_ALLOWED' : 'ERROR',
    };
  }
}
