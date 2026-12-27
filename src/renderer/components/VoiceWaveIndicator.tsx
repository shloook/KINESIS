import React, { useId } from 'react';
import { Check, Mic, MicOff, RotateCcw, X } from 'lucide-react';
import type { VoiceSearchController } from '@renderer/hooks/useVoiceSearch';

const IDLE_EQ_LEVELS: readonly [number, number, number, number, number] = [0, 0, 0, 0, 0];
const EQ_BAR_X = [1, 6.5, 12, 17.5, 23] as const;

/**
 * Audio-driven SVG equalizer bars modulated strictly in real-time by voice frequency bands
 * and amplitude. Freezes completely static at resting height whenever no speech is detected.
 */
export const VoiceAudioWaveSvg: React.FC<{
  compact?: boolean;
  eqLevels?: readonly [number, number, number, number, number];
  isSpeaking?: boolean;
}> = ({
  compact = false,
  eqLevels = IDLE_EQ_LEVELS,
  isSpeaking = false,
}) => {
  const gradId = `kv-wave-${useId().replace(/:/g, '')}`;
  return (
    <svg
      viewBox="0 0 28 16"
      data-speaking={isSpeaking ? 'true' : 'false'}
      className={compact ? 'kinesis-voice-wave h-3.5 w-6 shrink-0' : 'kinesis-voice-wave h-4 w-7 shrink-0'}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="var(--ws-accent)" />
          <stop offset="55%" stopColor="var(--accent-primary)" />
          <stop offset="100%" stopColor="var(--k-success)" />
        </linearGradient>
      </defs>
      {EQ_BAR_X.map((x, idx) => {
        const clamped = isSpeaking ? Math.min(1, Math.max(0, eqLevels[idx] ?? 0)) : 0;
        const scaleY = isSpeaking ? 0.22 + clamped * 0.78 : 0.2;
        const opacity = isSpeaking ? 0.65 + clamped * 0.35 : 0.45;
        return (
          <rect
            key={x}
            className="kinesis-voice-wave-bar"
            fill={`url(#${gradId})`}
            x={x}
            y="1"
            width="3"
            height="14"
            rx="1.5"
            style={{
              transform: `scaleY(${scaleY.toFixed(3)})`,
              opacity: Number(opacity.toFixed(2)),
            }}
          />
        );
      })}
    </svg>
  );
};

/**
 * Animated SVG pulsing dots used during mic warm-up (`requesting`) and on-device transcription.
 */
export const VoicePulsingDotsSvg: React.FC<{ tone?: 'capture' | 'transcribe' }> = ({
  tone = 'capture',
}) => (
  <svg
    viewBox="0 0 24 8"
    className="kinesis-voice-dots h-2 w-6 shrink-0"
    data-tone={tone}
    aria-hidden="true"
  >
    <circle className="kinesis-voice-dot" cx="4" cy="4" r="2.2" />
    <circle className="kinesis-voice-dot" cx="12" cy="4" r="2.2" />
    <circle className="kinesis-voice-dot" cx="20" cy="4" r="2.2" />
  </svg>
);

interface VoiceMicButtonProps {
  phase: VoiceSearchController['phase'];
  compact?: boolean;
  onClick: () => void;
}

/**
 * Borderless microphone button with active color shift and inline animation while capturing.
 */
export const VoiceMicButton: React.FC<VoiceMicButtonProps> = ({
  phase,
  compact = false,
  onClick,
}) => {
  const title =
    phase === 'listening'
      ? 'Stop and search voice query'
      : phase === 'requesting' || phase === 'transcribing'
        ? 'Cancel voice capture'
        : phase === 'error'
          ? 'Retry voice search'
          : 'Voice search (on-device)';

  return (
    <button
      type="button"
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={phase === 'requesting' || phase === 'listening'}
      data-mic-state={phase}
      className={compact ? 'mic-btn mic-btn--compact' : 'mic-btn'}
    >
      {phase === 'error' ? <MicOff /> : <Mic />}
    </button>
  );
};

interface InlineVoiceStripProps {
  voice: VoiceSearchController;
  variant?: 'compact' | 'hero';
}

/**
 * Inline active voice state rendered directly inside the Omnibox or New Tab search input pill.
 */
export const InlineVoiceStrip: React.FC<InlineVoiceStripProps> = ({
  voice,
  variant = 'compact',
}) => {
  const compact = variant === 'compact';

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {voice.phase === 'listening' ? (
        <VoiceAudioWaveSvg
          compact={compact}
          eqLevels={voice.eqLevels}
          isSpeaking={voice.isSpeaking}
        />
      ) : voice.phase === 'requesting' ? (
        <VoicePulsingDotsSvg tone="capture" />
      ) : voice.phase === 'transcribing' ? (
        <VoicePulsingDotsSvg tone="transcribe" />
      ) : voice.phase === 'done' ? (
        <Check className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--k-success-ink)' }} />
      ) : (
        <MicOff className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--k-danger-ink)' }} />
      )}

      <span
        className={
          compact
            ? 'min-w-0 flex-1 truncate font-sans text-[11.5px] font-medium'
            : 'min-w-0 flex-1 truncate font-sans text-[14px] font-medium'
        }
        style={{
          color:
            voice.phase === 'error'
              ? 'var(--k-danger-ink)'
              : voice.phase === 'done' || voice.phase === 'transcribing'
                ? 'var(--k-success-ink)'
                : 'var(--text-primary)',
        }}
      >
        {(voice.phase === 'done' || voice.phase === 'listening') && voice.transcript
          ? `“${voice.transcript}”`
          : voice.statusText || 'Listening… speak now'}
      </span>

      {voice.phase === 'listening' && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void voice.finish()}
          className="shrink-0 rounded-full px-2.5 py-0.5 text-[0.65625rem] font-semibold transition-colors"
          style={{ backgroundColor: 'var(--terracotta)', color: 'var(--charcoal)' }}
        >
          Search
        </button>
      )}

      {voice.phase === 'error' && (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void voice.retry()}
          className="k-btn inline-flex shrink-0 items-center gap-1 px-2.5 py-0.5 text-[0.65625rem]"
        >
          <RotateCcw className="h-2.5 w-2.5" />
          Retry
        </button>
      )}

      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={voice.cancel}
        title="Cancel voice search (Esc)"
        aria-label="Cancel voice search"
        className="k-nav-btn h-5 w-5 shrink-0"
      >
        <X className="h-3 w-3" />
      </button>
    </div>
  );
};
