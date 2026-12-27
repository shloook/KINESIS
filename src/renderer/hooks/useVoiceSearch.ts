import { useCallback, useEffect, useRef, useState } from 'react';
import { kinesisService } from '@renderer/services/kinesisService';
import {
  playErrorTone,
  playStartChime,
  playStopChime,
  playSuccessChime,
} from '@renderer/lib/voiceFeedback';
import { encodeMonoWav16k } from '@renderer/lib/wavEncoder';
import {
  NOISE_GATE_RMS_THRESHOLD,
  SILENT_EQ_LEVELS,
  computeEqualizerBands,
  type EqLevels,
} from '@renderer/lib/equalizer';
import { runWithSilentSpeechFallback } from '@renderer/lib/speechFallback';

export type { EqLevels };
export type VoicePhase = 'idle' | 'requesting' | 'listening' | 'transcribing' | 'done' | 'error';
export type VoiceTriggerSource = 'omnibox' | 'newtab';

export interface VoiceSearchController {
  phase: VoicePhase;
  source: VoiceTriggerSource | null;
  statusText: string;
  transcript: string;
  audioLevel: number;
  eqLevels: EqLevels;
  isSpeaking: boolean;
  isActive: boolean;
  isCapturing: boolean;
  start: (source?: VoiceTriggerSource) => Promise<void>;
  toggle: (source?: VoiceTriggerSource) => Promise<void>;
  finish: () => Promise<void>;
  cancel: () => void;
  retry: () => Promise<void>;
  dismissError: () => void;
}

interface UseVoiceSearchOptions {
  platform: 'darwin' | 'win32' | 'linux';
  engineName: string;
  onResult: (transcript: string) => void;
}

const MAX_RECORD_MS = 15000;
const MIN_CAPTURE_BEFORE_AUTOSTOP_MS = 450;
const SILENCE_AFTER_SPEECH_MS = 1400;
const SPEECH_RMS_THRESHOLD = 0.005;
const LOCAL_TRANSCRIBE_TIMEOUT_MS = 6500;
const WEB_SPEECH_TIMEOUT_MS = 8000;

interface SpeechRecResultEvent {
  results: ArrayLike<{ isFinal?: boolean } & ArrayLike<{ transcript: string }>>;
}

interface SpeechRecInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: SpeechRecResultEvent) => void) | null;
  onerror: ((e?: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

/**
 * Headless inline voice capture & on-device transcription controller:
 * - Immediate synchronous active state transition on click
 * - Web Audio chimes matching Google Search voice UX
 * - 6.5s local recognition timeout with seamless Web Speech API fallback
 * - Clean human-readable status messages (technical diagnostics go to console only)
 */
export function useVoiceSearch({
  platform: _platform,
  engineName,
  onResult,
}: UseVoiceSearchOptions): VoiceSearchController {
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [source, setSource] = useState<VoiceTriggerSource | null>(null);
  const [statusText, setStatusText] = useState('');
  const [transcript, setTranscript] = useState('');
  const [audioLevel, setAudioLevel] = useState(0);
  const [eqLevels, setEqLevels] = useState<EqLevels>(SILENT_EQ_LEVELS);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const phaseRef = useRef<VoicePhase>('idle');
  phaseRef.current = phase;
  const lastSourceRef = useRef<VoiceTriggerSource>('omnibox');
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const engineNameRef = useRef(engineName);
  engineNameRef.current = engineName;

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const freqDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const timeDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const silentGainRef = useRef<GainNode | null>(null);
  const webSpeechRef = useRef<SpeechRecInstance | null>(null);
  const webSpeechTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number>(0);
  const chunksRef = useRef<Float32Array[]>([]);
  const sampleRateRef = useRef<number>(48000);
  const activeRef = useRef<boolean>(false);
  const finishingRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const sessionGenRef = useRef<number>(0);
  const maxTimerRef = useRef<number | null>(null);
  const doneTimerRef = useRef<number | null>(null);
  const captureStartedAtRef = useRef<number>(0);
  const heardSpeechRef = useRef<boolean>(false);
  const lastLoudAtRef = useRef<number>(0);
  const lastLevelEmitRef = useRef<number>(0);
  const liveSessionIdRef = useRef<string | null>(null);
  const unsubscribeLiveRef = useRef<(() => void) | null>(null);

  const releaseLiveListener = useCallback(() => {
    if (unsubscribeLiveRef.current) {
      unsubscribeLiveRef.current();
      unsubscribeLiveRef.current = null;
    }
  }, []);

  const releaseAudio = useCallback(() => {
    activeRef.current = false;
    releaseLiveListener();
    if (liveSessionIdRef.current) {
      const sid = liveSessionIdRef.current;
      liveSessionIdRef.current = null;
      try {
        void kinesisService.voice.cancelLive(sid);
      } catch {
        // ignore when bridge unavailable
      }
    }
    if (maxTimerRef.current !== null) {
      window.clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
    if (webSpeechTimerRef.current !== null) {
      window.clearTimeout(webSpeechTimerRef.current);
      webSpeechTimerRef.current = null;
    }
    if (webSpeechRef.current) {
      try {
        webSpeechRef.current.onresult = null;
        webSpeechRef.current.onerror = null;
        webSpeechRef.current.onend = null;
        if (typeof webSpeechRef.current.abort === 'function') webSpeechRef.current.abort();
        else webSpeechRef.current.stop();
      } catch {
        // ignore
      }
      webSpeechRef.current = null;
    }
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (analyserRef.current) {
      try {
        analyserRef.current.disconnect();
      } catch {
        // ignore
      }
      analyserRef.current = null;
    }
    freqDataRef.current = null;
    timeDataRef.current = null;
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }
    if (silentGainRef.current) {
      try {
        silentGainRef.current.disconnect();
      } catch {
        // ignore
      }
      silentGainRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      streamRef.current = null;
    }
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => {});
    }
    audioCtxRef.current = null;
  }, []);

  const tryWebSpeechFallback = useCallback(
    (myGen: number): Promise<{ ok: boolean; text?: string; errorCode?: string }> => {
      const w = window as unknown as {
        SpeechRecognition?: new () => SpeechRecInstance;
        webkitSpeechRecognition?: new () => SpeechRecInstance;
      };
      const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
      if (!Ctor) return Promise.resolve({ ok: false, errorCode: 'unavailable' });

      return new Promise((resolve) => {
        let settled = false;
        const done = (res: { ok: boolean; text?: string; errorCode?: string }) => {
          if (settled) return;
          settled = true;
          if (webSpeechTimerRef.current !== null) {
            window.clearTimeout(webSpeechTimerRef.current);
            webSpeechTimerRef.current = null;
          }
          if (webSpeechRef.current) {
            webSpeechRef.current.onresult = null;
            webSpeechRef.current.onerror = null;
            webSpeechRef.current.onend = null;
            webSpeechRef.current = null;
          }
          resolve(res);
        };
        if (sessionGenRef.current !== myGen || !mountedRef.current) {
          done({ ok: false, errorCode: 'cancelled' });
          return;
        }
        try {
          const rec = new Ctor();
          webSpeechRef.current = rec;
          rec.lang = navigator.language || 'en-US';
          rec.interimResults = true;
          rec.maxAlternatives = 1;
          let latestText = '';
          rec.onresult = (e) => {
            const parts: string[] = [];
            let hasFinal = false;
            for (let i = 0; i < (e.results?.length ?? 0); i += 1) {
              const item = e.results[i];
              const chunk = item?.[0]?.transcript?.trim();
              if (chunk) parts.push(chunk);
              if (item?.isFinal) hasFinal = true;
            }
            const combined = parts.join(' ').trim();
            if (combined) {
              latestText = combined;
              if (mountedRef.current && sessionGenRef.current === myGen) {
                setTranscript(combined);
              }
              if (hasFinal) {
                done({ ok: true, text: combined });
              }
            }
          };
          rec.onerror = (e) => {
            done({ ok: false, errorCode: e?.error || 'error' });
          };
          rec.onend = () => {
            done(latestText ? { ok: true, text: latestText } : { ok: false, errorCode: 'ended' });
          };
          rec.start();
          webSpeechTimerRef.current = window.setTimeout(() => {
            try {
              rec.stop();
            } catch {
              // ignore
            }
            done(latestText ? { ok: true, text: latestText } : { ok: false, errorCode: 'timeout' });
          }, WEB_SPEECH_TIMEOUT_MS);
        } catch {
          done({ ok: false, errorCode: 'start-failed' });
        }
      });
    },
    []
  );

  const resetToIdle = useCallback(() => {
    sessionGenRef.current += 1;
    if (doneTimerRef.current !== null) {
      window.clearTimeout(doneTimerRef.current);
      doneTimerRef.current = null;
    }
    releaseAudio();
    chunksRef.current = [];
    finishingRef.current = false;
    heardSpeechRef.current = false;
    if (!mountedRef.current) return;
    setPhase('idle');
    setSource(null);
    setStatusText('');
    setTranscript('');
    setAudioLevel(0);
    setEqLevels(SILENT_EQ_LEVELS);
    setIsSpeaking(false);
  }, [releaseAudio]);

  const finish = useCallback(async () => {
    if (liveSessionIdRef.current) {
      if (finishingRef.current) return;
      finishingRef.current = true;
      const sid = liveSessionIdRef.current;
      setAudioLevel(0);
      setEqLevels(SILENT_EQ_LEVELS);
      setIsSpeaking(false);
      setPhase('transcribing');
      setStatusText('Listening…');
      await kinesisService.voice.stopLive(sid);
      return;
    }
    if (finishingRef.current || !activeRef.current) return;
    finishingRef.current = true;
    const myGen = sessionGenRef.current;
    const captured = chunksRef.current;
    const rate = sampleRateRef.current;
    chunksRef.current = [];
    setAudioLevel(0);
    setEqLevels(SILENT_EQ_LEVELS);
    setIsSpeaking(false);
    releaseAudio();

    if (!mountedRef.current || sessionGenRef.current !== myGen) return;
    if (captured.length === 0) {
      playErrorTone();
      setPhase('error');
      setStatusText('Could not hear clearly. Please try again.');
      return;
    }

    setPhase('transcribing');
    setStatusText('Listening…');

    const commitTranscript = (clean: string) => {
      playSuccessChime();
      setTranscript(clean);
      setPhase('done');
      setStatusText(`Searching ${engineNameRef.current}…`);
      doneTimerRef.current = window.setTimeout(() => {
        if (!mountedRef.current || sessionGenRef.current !== myGen) return;
        onResultRef.current(clean);
        resetToIdle();
      }, 420);
    };

    const wav = encodeMonoWav16k(captured, rate);
    const outcome = await runWithSilentSpeechFallback({
      timeoutMs: LOCAL_TRANSCRIBE_TIMEOUT_MS,
      runPrimary: async () => {
        const res = await kinesisService.voice.transcribe(wav, navigator.language || 'en-US');
        return { ok: res.ok, text: res.text, code: res.code };
      },
      runWebSpeechFallback: () => tryWebSpeechFallback(myGen),
      onFallbackStart: () => {
        if (!mountedRef.current || sessionGenRef.current !== myGen) return;
        setEqLevels(SILENT_EQ_LEVELS);
        setIsSpeaking(false);
        setPhase('listening');
        setStatusText('Listening… speak now');
      },
    });
    if (!mountedRef.current || sessionGenRef.current !== myGen) return;

    if (outcome.ok && outcome.text) {
      commitTranscript(outcome.text);
      return;
    }

    playErrorTone();
    setTranscript('');
    setPhase('error');
    setStatusText(
      outcome.code === 'NOT_ALLOWED'
        ? 'Speech recognition permission is required.'
        : 'Could not hear clearly. Please try again.'
    );
  }, [releaseAudio, resetToIdle, tryWebSpeechFallback]);

  const start = useCallback(
    async (triggerSource: VoiceTriggerSource = 'omnibox') => {
      if (doneTimerRef.current !== null) {
        window.clearTimeout(doneTimerRef.current);
        doneTimerRef.current = null;
      }
      releaseAudio();
      sessionGenRef.current += 1;
      const myGen = sessionGenRef.current;

      lastSourceRef.current = triggerSource;
      finishingRef.current = false;
      heardSpeechRef.current = false;
      chunksRef.current = [];

      // Synchronously enter active visual state on click before awaiting hardware mic access.
      setSource(triggerSource);
      setTranscript('');
      setPhase('requesting');
      setStatusText('Starting mic…');

      const commitTranscript = (clean: string) => {
        playSuccessChime();
        setTranscript(clean);
        setPhase('done');
        setStatusText(`Searching ${engineNameRef.current}…`);
        doneTimerRef.current = window.setTimeout(() => {
          if (!mountedRef.current || sessionGenRef.current !== myGen) return;
          onResultRef.current(clean);
          resetToIdle();
        }, 380);
      };

      // Primary macOS backend: native in-process AVAudioEngine -> SFSpeechAudioBufferRecognitionRequest
      // (bypasses Chromium getUserMedia/ScriptProcessor clipping, resampling, and base64 WAV IPC).
      try {
        const liveRes = await kinesisService.voice.startLive(navigator.language || 'en-US');
        if (!mountedRef.current || sessionGenRef.current !== myGen) {
          if (liveRes?.sessionId) void kinesisService.voice.cancelLive(liveRes.sessionId);
          return;
        }
        if (liveRes?.ok && liveRes.sessionId) {
          const sid = liveRes.sessionId;
          liveSessionIdRef.current = sid;
          activeRef.current = true;
          releaseLiveListener();
          unsubscribeLiveRef.current = kinesisService.events.onVoiceEvent((ev) => {
            if (!mountedRef.current || sessionGenRef.current !== myGen || ev.sessionId !== sid) return;
            if (ev.type === 'listening') {
              playStartChime();
              setPhase('listening');
              setStatusText('Listening… speak now');
              return;
            }
            if (ev.type === 'level') {
              if (ev.speaking) {
                heardSpeechRef.current = true;
                setAudioLevel(Math.min(1, ev.rms * 18));
                setEqLevels(ev.bands);
                setIsSpeaking(true);
              } else {
                setAudioLevel(0);
                setEqLevels(SILENT_EQ_LEVELS);
                setIsSpeaking(false);
              }
              return;
            }
            if (ev.type === 'partial') {
              if (ev.text) {
                heardSpeechRef.current = true;
                setTranscript(ev.text);
              }
              return;
            }
            if (ev.type === 'done') {
              activeRef.current = false;
              releaseLiveListener();
              liveSessionIdRef.current = null;
              setAudioLevel(0);
              setEqLevels(SILENT_EQ_LEVELS);
              setIsSpeaking(false);

              const clean = ev.text?.trim();
              if (ev.ok && clean) {
                commitTranscript(clean);
                return;
              }
              if (ev.code === 'MIC_DENIED') {
                playErrorTone();
                setPhase('error');
                setStatusText('Microphone access is required.');
                return;
              }
              if (ev.code === 'NOT_ALLOWED') {
                void runWithSilentSpeechFallback({
                  timeoutMs: 100,
                  runPrimary: async () => ({ ok: false, code: 'NOT_ALLOWED' }),
                  runWebSpeechFallback: () => tryWebSpeechFallback(myGen),
                  onFallbackStart: () => {
                    if (!mountedRef.current || sessionGenRef.current !== myGen) return;
                    setPhase('listening');
                    setStatusText('Listening… speak now');
                  },
                }).then((fb) => {
                  if (!mountedRef.current || sessionGenRef.current !== myGen) return;
                  if (fb.ok && fb.text) {
                    commitTranscript(fb.text);
                  } else {
                    playErrorTone();
                    setTranscript('');
                    setPhase('error');
                    setStatusText('Speech recognition permission is required.');
                  }
                });
                return;
              }
              // Silent fallback to Web Speech API on timeout / empty / failure.
              void runWithSilentSpeechFallback({
                timeoutMs: 100,
                runPrimary: async () => ({ ok: false, code: ev.code ?? 'EXIT' }),
                runWebSpeechFallback: () => tryWebSpeechFallback(myGen),
                onFallbackStart: () => {
                  if (!mountedRef.current || sessionGenRef.current !== myGen) return;
                  setPhase('listening');
                  setStatusText('Listening… speak now');
                },
              }).then((fb) => {
                if (!mountedRef.current || sessionGenRef.current !== myGen) return;
                if (fb.ok && fb.text) {
                  commitTranscript(fb.text);
                } else {
                  playErrorTone();
                  setTranscript('');
                  setPhase('error');
                  setStatusText('Could not hear clearly. Please try again.');
                }
              });
            }
          });
          return;
        }
      } catch {
        // Fall through cleanly to Web Audio / VoiceEngine path if live bridge is unavailable.
      }

      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          throw Object.assign(new Error('Microphone API unavailable'), { name: 'NotFoundError' });
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            // Keep echoCancellation & noiseSuppression off for local dictation so speaker chimes
            // and quiet voices are not attenuated before reaching the speech recognizer.
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: true,
          },
        });
        if (!mountedRef.current || sessionGenRef.current !== myGen) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        const w = window as unknown as {
          AudioContext?: typeof AudioContext;
          webkitAudioContext?: typeof AudioContext;
        };
        const AudioCtor = w.AudioContext ?? w.webkitAudioContext;
        if (!AudioCtor) {
          stream.getTracks().forEach((t) => t.stop());
          throw new Error('AudioContext unavailable');
        }

        const ctx = new AudioCtor();
        if (ctx.state === 'suspended') await ctx.resume();
        if (!mountedRef.current || sessionGenRef.current !== myGen) {
          stream.getTracks().forEach((t) => t.stop());
          void ctx.close().catch(() => {});
          return;
        }

        const srcNode = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.65;
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;

        srcNode.connect(analyser);
        srcNode.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);

        streamRef.current = stream;
        audioCtxRef.current = ctx;
        sourceNodeRef.current = srcNode;
        analyserRef.current = analyser;
        freqDataRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
        timeDataRef.current = new Uint8Array(new ArrayBuffer(analyser.fftSize));
        processorRef.current = processor;
        silentGainRef.current = silentGain;
        sampleRateRef.current = ctx.sampleRate;
        activeRef.current = true;
        captureStartedAtRef.current = performance.now();
        lastLoudAtRef.current = captureStartedAtRef.current;

        for (const track of stream.getAudioTracks()) {
          track.onended = () => {
            if (!activeRef.current || sessionGenRef.current !== myGen) return;
            if (heardSpeechRef.current) {
              void finish();
            } else {
              releaseAudio();
              if (!mountedRef.current) return;
              playErrorTone();
              setPhase('error');
              setStatusText('Microphone disconnected. Please try again.');
            }
          };
        }

        processor.onaudioprocess = (event) => {
          if (!activeRef.current || sessionGenRef.current !== myGen) return;
          const input = event.inputBuffer.getChannelData(0);
          chunksRef.current.push(new Float32Array(input));
          let sumSq = 0;
          for (let i = 0; i < input.length; i += 4) {
            sumSq += input[i] * input[i];
          }
          const rms = Math.sqrt(sumSq / Math.max(1, input.length / 4));
          const nowMs = performance.now();
          if (rms > SPEECH_RMS_THRESHOLD) {
            heardSpeechRef.current = true;
            lastLoudAtRef.current = nowMs;
          }
        };

        playStartChime();
        setPhase('listening');
        setStatusText('Listening… speak now');

        // Real-time vocal frequency/amplitude modulation for the 5 equalizer bars.
        // Immediately freezes to flat static state whenever audio energy falls below threshold.
        let wasSpeaking = false;
        const tick = () => {
          if (!activeRef.current || sessionGenRef.current !== myGen) return;
          const now = performance.now();
          const analyserNode = analyserRef.current;
          const freqBuf = freqDataRef.current;
          const timeBuf = timeDataRef.current;
          if (analyserNode && freqBuf && timeBuf && now - lastLevelEmitRef.current > 33) {
            lastLevelEmitRef.current = now;
            analyserNode.getByteTimeDomainData(timeBuf);
            analyserNode.getByteFrequencyData(freqBuf);
            const frame = computeEqualizerBands(timeBuf, freqBuf, NOISE_GATE_RMS_THRESHOLD);
            if (frame.speaking) {
              wasSpeaking = true;
              heardSpeechRef.current = true;
              lastLoudAtRef.current = now;
              setAudioLevel(Math.min(1, frame.rms * 18));
              setEqLevels(frame.bands);
              setIsSpeaking(true);
            } else if (wasSpeaking) {
              wasSpeaking = false;
              setAudioLevel(0);
              setEqLevels(SILENT_EQ_LEVELS);
              setIsSpeaking(false);
            }
          }
          if (
            heardSpeechRef.current &&
            now - captureStartedAtRef.current > MIN_CAPTURE_BEFORE_AUTOSTOP_MS &&
            now - lastLoudAtRef.current > SILENCE_AFTER_SPEECH_MS
          ) {
            void finish();
            return;
          }
          rafRef.current = window.requestAnimationFrame(tick);
        };
        rafRef.current = window.requestAnimationFrame(tick);

        maxTimerRef.current = window.setTimeout(() => {
          if (sessionGenRef.current === myGen) {
            void finish();
          }
        }, MAX_RECORD_MS);
      } catch (err: unknown) {
        releaseAudio();
        if (!mountedRef.current || sessionGenRef.current !== myGen) return;
        const name = err instanceof Error ? err.name : '';
        playErrorTone();
        setPhase('error');
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setStatusText('Microphone access is required.');
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setStatusText('No microphone detected.');
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          setStatusText('Microphone is in use by another app.');
        } else {
          setStatusText('Voice search is unavailable right now.');
        }
      }
    },
    [finish, releaseAudio, releaseLiveListener, resetToIdle, tryWebSpeechFallback]
  );

  const cancel = useCallback(() => {
    if (phaseRef.current === 'idle') return;
    if (phaseRef.current === 'listening' || phaseRef.current === 'requesting') {
      playStopChime();
    }
    resetToIdle();
  }, [resetToIdle]);

  const retry = useCallback(async () => {
    await start(lastSourceRef.current);
  }, [start]);

  const toggle = useCallback(
    async (triggerSource: VoiceTriggerSource = 'omnibox') => {
      const current = phaseRef.current;
      if (current === 'idle') {
        await start(triggerSource);
      } else if (current === 'listening') {
        if (liveSessionIdRef.current || chunksRef.current.length > 0) {
          await finish();
        } else {
          cancel();
        }
      } else if (current === 'error') {
        await start(triggerSource);
      } else {
        cancel();
      }
    },
    [cancel, finish, start]
  );

  useEffect(() => {
    mountedRef.current = true;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && phaseRef.current !== 'idle') {
        e.preventDefault();
        cancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('keydown', onKeyDown);
      if (doneTimerRef.current !== null) {
        window.clearTimeout(doneTimerRef.current);
        doneTimerRef.current = null;
      }
      releaseAudio();
    };
  }, [cancel, releaseAudio]);

  return {
    phase,
    source,
    statusText,
    transcript,
    audioLevel,
    eqLevels,
    isSpeaking,
    isActive: phase !== 'idle',
    isCapturing: phase === 'requesting' || phase === 'listening' || phase === 'transcribing',
    start,
    toggle,
    finish,
    cancel,
    retry,
    dismissError: resetToIdle,
  };
}
