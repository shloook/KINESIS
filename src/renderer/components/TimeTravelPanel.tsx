import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Cpu,
  HelpCircle,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Trash2,
} from 'lucide-react';
import {
  TIME_TRAVEL_CATEGORIES,
  type TimeTravelCategory,
  type TimeTravelSnapshotPayload,
  type TimeTravelWhyResult,
} from '@shared/timeTravel';
import { kinesisService } from '@renderer/services/kinesisService';

interface TimeTravelPanelProps {
  activeTabId: string;
}

type InspectorTab = 'state' | 'why' | 'memory';

const CATEGORY_COLORS: Record<TimeTravelCategory, string> = {
  dom: '#5A98C4',
  css: '#E5A14B',
  network: '#E07A5F',
  storage: '#4DAE7E',
  console: '#cbd5e1',
  input: '#E8834A',
};

export const TimeTravelPanel: React.FC<TimeTravelPanelProps> = ({ activeTabId }) => {
  const [snapshot, setSnapshot] = useState<TimeTravelSnapshotPayload | null>(null);
  const [uptoSeq, setUptoSeq] = useState<number | undefined>(undefined);
  const [skippedSeqs, setSkippedSeqs] = useState<number[]>([]);
  const [activeCategories, setActiveCategories] = useState<Set<TimeTravelCategory>>(
    () => new Set(TIME_TRAVEL_CATEGORIES)
  );
  const [selectedSeq, setSelectedSeq] = useState<number | null>(null);
  const [whyResult, setWhyResult] = useState<TimeTravelWhyResult | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('state');
  const [playing, setPlaying] = useState(false);

  const loadSnapshot = useCallback(
    async (seqOverride?: number, skippedOverride?: number[]) => {
      const targetSeq = seqOverride !== undefined ? seqOverride : uptoSeq;
      const skipped = skippedOverride ?? skippedSeqs;
      const next = await kinesisService.timeTravel.get(activeTabId, {
        uptoSeq: targetSeq,
        skippedSeqs: skipped,
      });
      setSnapshot(next);
      return next;
    },
    [activeTabId, skippedSeqs, uptoSeq]
  );

  // Reset timeline view when switching tabs
  useEffect(() => {
    setUptoSeq(undefined);
    setSkippedSeqs([]);
    setSelectedSeq(null);
    setWhyResult(null);
    setPlaying(false);
    void kinesisService.timeTravel
      .get(activeTabId)
      .then((next) => {
        setSnapshot(next);
        if (next.latestSeq > 0) setSelectedSeq(next.latestSeq);
      })
      .catch(() => {});
  }, [activeTabId]);

  // Light polling when idle at live edge so new tab events surface without IPC spam
  useEffect(() => {
    if (playing || uptoSeq !== undefined) return;
    const timer = window.setInterval(() => {
      void loadSnapshot();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [loadSnapshot, playing, uptoSeq]);

  // Deterministic playback stepper
  useEffect(() => {
    if (!playing || !snapshot || snapshot.events.length === 0) return;
    const ordered = snapshot.events.map((e) => e.seq);
    const current = uptoSeq ?? snapshot.latestSeq;
    const idx = ordered.findIndex((s) => s >= current);
    if (idx === -1 || idx >= ordered.length - 1) {
      setPlaying(false);
      return;
    }
    const t = window.setTimeout(() => {
      const nextSeq = ordered[idx + 1];
      setUptoSeq(nextSeq);
      setSelectedSeq(nextSeq);
      void loadSnapshot(nextSeq, skippedSeqs);
    }, 320);
    return () => window.clearTimeout(t);
  }, [loadSnapshot, playing, skippedSeqs, snapshot, uptoSeq]);

  const filteredEvents = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.events.filter((e) => activeCategories.has(e.category));
  }, [activeCategories, snapshot]);

  const effectiveSeq = uptoSeq ?? snapshot?.latestSeq ?? 0;
  const maxSeq = snapshot?.latestSeq ?? 0;
  const minSeq = snapshot && snapshot.events.length > 0 ? snapshot.events[0].seq : 0;

  const toggleCategory = (cat: TimeTravelCategory) => {
    setActiveCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) {
        if (next.size > 1) next.delete(cat);
      } else {
        next.add(cat);
      }
      return next;
    });
  };

  const toggleSkip = (seq: number) => {
    setSkippedSeqs((prev) => {
      const next = prev.includes(seq) ? prev.filter((s) => s !== seq) : [...prev, seq];
      void loadSnapshot(effectiveSeq, next);
      if (selectedSeq !== null) {
        void kinesisService.timeTravel.explainWhy(activeTabId, selectedSeq, next).then(setWhyResult);
      }
      return next;
    });
  };

  const inspectEvent = (seq: number) => {
    setSelectedSeq(seq);
    setInspectorTab('why');
    void kinesisService.timeTravel
      .explainWhy(activeTabId, seq, skippedSeqs)
      .then(setWhyResult);
  };

  const stepBy = (delta: number) => {
    if (!snapshot || snapshot.events.length === 0) return;
    setPlaying(false);
    const seqs = snapshot.events.map((e) => e.seq);
    let idx = seqs.findIndex((s) => s >= effectiveSeq);
    if (idx === -1) idx = seqs.length - 1;
    const nextIdx = Math.max(0, Math.min(seqs.length - 1, idx + delta));
    const nextSeq = seqs[nextIdx];
    setUptoSeq(nextSeq);
    setSelectedSeq(nextSeq);
    void loadSnapshot(nextSeq, skippedSeqs);
  };

  const handlePlayToggle = () => {
    if (!snapshot || snapshot.events.length === 0) return;
    if (!playing && effectiveSeq >= maxSeq) {
      setUptoSeq(minSeq);
      setSelectedSeq(minSeq);
      void loadSnapshot(minSeq, skippedSeqs);
    }
    setPlaying((v) => !v);
  };

  const handleClear = async () => {
    await kinesisService.timeTravel.clear(activeTabId);
    setUptoSeq(undefined);
    setSkippedSeqs([]);
    setSelectedSeq(null);
    setWhyResult(null);
    setPlaying(false);
    await loadSnapshot(undefined, []);
  };

  const derived = snapshot?.derived;
  const kbUsed = snapshot ? (snapshot.byteSize / 1024).toFixed(1) : '0.0';
  const mbCap = snapshot ? (snapshot.ringConfig.maxBytes / (1024 * 1024)).toFixed(0) : '64';

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden font-mono"
      style={{
        backgroundColor: 'var(--surface-base)',
        color: 'var(--fg-primary)',
        fontSize: 'var(--text-xs)',
      }}
    >
      {/* Solid Scrubber & Playback Bar */}
      <div
        className="flex shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5"
        style={{ backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Step Back (Prev)"
            disabled={!snapshot || snapshot.events.length === 0 || effectiveSeq <= minSeq}
            onClick={() => stepBy(-1)}
            className="flex h-6 w-6 items-center justify-center rounded-[var(--radius-control)] border disabled:opacity-40"
            style={{
              backgroundColor: 'var(--surface-base)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--fg-primary)',
            }}
          >
            <SkipBack className="h-3 w-3" />
          </button>
          <button
            type="button"
            title={playing ? 'Pause replay' : 'Play replay'}
            disabled={!snapshot || snapshot.events.length === 0}
            onClick={handlePlayToggle}
            className="flex h-6 items-center gap-1 rounded-[var(--radius-control)] border px-2 font-semibold disabled:opacity-40"
            style={{
              backgroundColor: playing ? 'var(--accent-primary)' : 'var(--surface-base)',
              borderColor: playing ? 'var(--accent-primary)' : 'var(--border-subtle)',
              color: playing ? 'var(--on-accent)' : 'var(--fg-primary)',
            }}
          >
            {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            <span>{playing ? 'Pause' : 'Play'}</span>
          </button>
          <button
            type="button"
            title="Step Forward (Next)"
            disabled={!snapshot || snapshot.events.length === 0 || effectiveSeq >= maxSeq}
            onClick={() => stepBy(1)}
            className="flex h-6 w-6 items-center justify-center rounded-[var(--radius-control)] border disabled:opacity-40"
            style={{
              backgroundColor: 'var(--surface-base)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--fg-primary)',
            }}
          >
            <SkipForward className="h-3 w-3" />
          </button>
        </div>

        {/* Range Scrubber */}
        <input
          type="range"
          min={minSeq}
          max={Math.max(minSeq, maxSeq)}
          value={Math.max(minSeq, Math.min(effectiveSeq, Math.max(minSeq, maxSeq)))}
          disabled={!snapshot || snapshot.events.length === 0}
          aria-label="Timeline event scrubber"
          onChange={(e) => {
            setPlaying(false);
            const seq = Number(e.target.value);
            setUptoSeq(seq >= maxSeq ? undefined : seq);
            setSelectedSeq(seq);
            void loadSnapshot(seq, skippedSeqs);
          }}
          className="h-1.5 min-w-[10rem] flex-1 cursor-pointer accent-[#E5A14B]"
        />

        <span className="shrink-0 tabular-nums" style={{ color: 'var(--fg-secondary)' }}>
          #{effectiveSeq} / #{maxSeq}
        </span>

        <span
          className="hidden shrink-0 rounded-full border px-2 py-0.5 tabular-nums md:inline"
          style={{
            borderColor: 'var(--border-subtle)',
            backgroundColor: 'var(--surface-base)',
            color: 'var(--fg-muted)',
          }}
          title="Bounded ring buffer capacity"
        >
          {snapshot?.totalRecorded ?? 0} ev · {kbUsed}KB / {mbCap}MB
          {snapshot && snapshot.evictedCount > 0 ? ` (${snapshot.evictedCount} evicted)` : ''}
        </span>

        {skippedSeqs.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setSkippedSeqs([]);
              void loadSnapshot(effectiveSeq, []);
            }}
            className="rounded-full border px-2 py-0.5 font-semibold"
            style={{
              borderColor: 'var(--accent-primary)',
              backgroundColor: 'var(--k-accent-soft)',
              color: 'var(--accent-primary)',
            }}
          >
            Reset {skippedSeqs.length} skipped
          </button>
        )}

        <button
          type="button"
          title="Clear tab timeline"
          onClick={() => void handleClear()}
          className="flex h-6 w-6 items-center justify-center rounded-[var(--radius-control)] border"
          style={{
            backgroundColor: 'var(--surface-base)',
            borderColor: 'var(--border-subtle)',
            color: 'var(--fg-secondary)',
          }}
        >
          <Trash2 className="h-3 w-3" />
        </button>
      </div>

      {/* Category Filter Row */}
      <div
        className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b px-3 py-1"
        style={{ backgroundColor: 'var(--surface-base)', borderColor: 'var(--border-subtle)' }}
      >
        <Clock className="h-3 w-3 shrink-0" style={{ color: 'var(--fg-muted)' }} />
        {TIME_TRAVEL_CATEGORIES.map((cat) => {
          const active = activeCategories.has(cat);
          return (
            <button
              key={cat}
              type="button"
              onClick={() => toggleCategory(cat)}
              className="rounded-full border px-2 py-0.5 text-[0.625rem] font-semibold uppercase transition-colors"
              style={{
                borderColor: active ? CATEGORY_COLORS[cat] : 'var(--border-subtle)',
                backgroundColor: active ? 'var(--surface-hover)' : 'var(--surface-elevated)',
                color: active ? CATEGORY_COLORS[cat] : 'var(--fg-muted)',
              }}
            >
              {cat}
            </button>
          );
        })}
      </div>

      {/* Split Log + Inspector */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Append-Only Event Stream */}
        <div className="kinesis-scroll min-w-0 flex-1 overflow-y-auto px-2 py-1.5">
          {filteredEvents.length === 0 ? (
            <div className="py-8 text-center" style={{ color: 'var(--fg-muted)' }}>
              No timeline events captured yet for this tab. Navigate to an HTTP(S) page to start
              deterministic baseline + delta logging.
            </div>
          ) : (
            <div className="space-y-0.5">
              {filteredEvents.map((ev) => {
                const isSkipped = skippedSeqs.includes(ev.seq);
                const isFuture = ev.seq > effectiveSeq;
                const isSelected = ev.seq === selectedSeq;
                return (
                  <div
                    key={ev.seq}
                    onClick={() => inspectEvent(ev.seq)}
                    className="flex cursor-pointer items-center gap-2 rounded-[var(--radius-control)] border px-2 py-1 transition-colors"
                    style={{
                      backgroundColor: isSelected ? 'var(--surface-hover)' : 'transparent',
                      borderColor: isSelected ? 'var(--border-strong)' : 'transparent',
                      opacity: isFuture ? 0.38 : isSkipped ? 0.55 : 1,
                    }}
                  >
                    <span className="w-9 shrink-0 tabular-nums" style={{ color: 'var(--fg-muted)' }}>
                      #{ev.seq}
                    </span>
                    <span
                      className="shrink-0 rounded px-1.5 py-0.5 text-[0.5625rem] font-semibold uppercase"
                      style={{
                        backgroundColor: 'var(--surface-elevated)',
                        color: CATEGORY_COLORS[ev.category],
                      }}
                    >
                      {ev.category}
                    </span>
                    <span
                      className="shrink-0 max-w-[11rem] truncate font-semibold"
                      style={{
                        color: 'var(--fg-primary)',
                        textDecoration: isSkipped ? 'line-through' : 'none',
                      }}
                    >
                      {ev.target}
                    </span>
                    <span
                      className="min-w-0 flex-1 truncate"
                      style={{
                        color: 'var(--fg-secondary)',
                        textDecoration: isSkipped ? 'line-through' : 'none',
                      }}
                    >
                      {ev.summary}
                    </span>
                    {ev.parentSeq !== null && (
                      <span className="shrink-0 text-[0.625rem]" style={{ color: 'var(--fg-muted)' }}>
                        ←#{ev.parentSeq}
                      </span>
                    )}
                    <button
                      type="button"
                      title={isSkipped ? 'Restore event in What-If replay' : 'Skip event (What-If replay)'}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSkip(ev.seq);
                      }}
                      className="shrink-0 rounded-full border px-1.5 py-0.5 text-[0.5625rem] font-semibold uppercase"
                      style={{
                        borderColor: isSkipped ? 'var(--accent-primary)' : 'var(--border-subtle)',
                        backgroundColor: isSkipped ? 'var(--k-accent-soft)' : 'var(--surface-elevated)',
                        color: isSkipped ? 'var(--accent-primary)' : 'var(--fg-muted)',
                      }}
                    >
                      {isSkipped ? 'Skipped' : 'Skip'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Inspector: State / Why / Memory */}
        <aside
          className="flex w-[clamp(15rem,30%,22rem)] shrink-0 flex-col border-l"
          style={{ backgroundColor: 'var(--surface-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex shrink-0 border-b px-1.5 py-1 gap-1" style={{ borderColor: 'var(--border-subtle)' }}>
            {(
              [
                ['state', 'State', Clock],
                ['why', 'Why', HelpCircle],
                ['memory', 'Memory', Cpu],
              ] as const
            ).map(([id, label, Icon]) => {
              const active = inspectorTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setInspectorTab(id)}
                  className="flex flex-1 items-center justify-center gap-1 rounded-[var(--radius-control)] py-1 text-[0.625rem] font-semibold"
                  style={{
                    backgroundColor: active ? 'var(--surface-hover)' : 'transparent',
                    color: active ? 'var(--fg-primary)' : 'var(--fg-muted)',
                  }}
                >
                  <Icon className="h-3 w-3" />
                  {label}
                </button>
              );
            })}
          </div>

          <div className="kinesis-scroll selectable flex-1 overflow-y-auto p-2.5 text-[0.65625rem]">
            {inspectorTab === 'state' && derived && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-1.5">
                  <MiniMetric label="Applied" value={derived.appliedCount} />
                  <MiniMetric label="Skipped" value={derived.skippedCount} />
                  <MiniMetric label="DOM Nodes" value={Object.keys(derived.domNodes).length} />
                  <MiniMetric label="CSS Vars" value={Object.keys(derived.cssVars).length} />
                  <MiniMetric
                    label="Storage Keys"
                    value={
                      Object.keys(derived.storage.localStorage).length +
                      Object.keys(derived.storage.sessionStorage).length
                    }
                  />
                  <MiniMetric label="Network" value={derived.networkEntries.length} />
                </div>
                <div style={{ color: 'var(--fg-muted)' }}>
                  Scroll: ({derived.scroll.x}, {derived.scroll.y}) · Cookies:{' '}
                  {derived.storage.cookies.length} · Console: {derived.consoleEntries.length}
                </div>
              </div>
            )}

            {inspectorTab === 'why' && (
              <div className="space-y-2">
                {!whyResult || whyResult.chain.length === 0 ? (
                  <div style={{ color: 'var(--fg-muted)' }}>
                    Click any event row to trace its causal parent chain backward.
                  </div>
                ) : (
                  <>
                    <div
                      className="rounded-[var(--radius-control)] border p-2 leading-relaxed"
                      style={{
                        backgroundColor: 'var(--surface-base)',
                        borderColor: 'var(--border-subtle)',
                        color: 'var(--fg-primary)',
                      }}
                    >
                      {whyResult.explanation}
                    </div>
                    <div className="space-y-1">
                      {whyResult.chain.map((link) => (
                        <div
                          key={link.seq}
                          className="rounded-[var(--radius-control)] border px-2 py-1"
                          style={{
                            borderColor: link.skipped ? 'var(--accent-primary)' : 'var(--border-subtle)',
                            backgroundColor: 'var(--surface-base)',
                          }}
                        >
                          <div className="flex items-center justify-between">
                            <span style={{ color: CATEGORY_COLORS[link.category] }}>
                              #{link.seq} · {link.action}
                            </span>
                            {link.skipped && (
                              <span style={{ color: 'var(--accent-primary)' }}>SKIPPED</span>
                            )}
                          </div>
                          <div className="truncate" style={{ color: 'var(--fg-secondary)' }}>
                            {link.target}: {link.summary}
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {inspectorTab === 'memory' && derived && (
              <div className="space-y-1.5">
                <div style={{ color: 'var(--fg-secondary)' }}>
                  Retained: {(derived.retainedBytes / 1024).toFixed(2)} KB across{' '}
                  {derived.memoryNodes.filter((n) => n.retained).length} active node(s)
                </div>
                {derived.memoryNodes.slice(-40).reverse().map((node) => (
                  <div
                    key={node.id}
                    className="rounded-[var(--radius-control)] border px-2 py-1"
                    style={{
                      backgroundColor: 'var(--surface-base)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="truncate font-semibold" style={{ color: 'var(--fg-primary)' }}>
                        {node.kind}
                      </span>
                      <span
                        style={{ color: node.retained ? 'var(--accent-primary)' : 'var(--k-success-ink)' }}
                      >
                        {node.retained ? 'retained' : `freed #${node.freedAtSeq}`}
                      </span>
                    </div>
                    <div className="truncate" style={{ color: 'var(--fg-muted)' }}>
                      {node.label} · {node.bytes}B · alloc #{node.allocatedAtSeq}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};

function MiniMetric({ label, value }: { label: string; value: number }) {
  return (
    <div
      className="rounded-[var(--radius-control)] border px-2 py-1.5"
      style={{ backgroundColor: 'var(--surface-base)', borderColor: 'var(--border-subtle)' }}
    >
      <div className="text-[0.5625rem] uppercase" style={{ color: 'var(--fg-muted)' }}>
        {label}
      </div>
      <div className="text-sm font-semibold tabular-nums" style={{ color: 'var(--fg-primary)' }}>
        {value}
      </div>
    </div>
  );
}
