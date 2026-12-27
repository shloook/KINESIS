import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, LockOpen, Search, Sheet } from 'lucide-react';
import * as XLSX from 'xlsx';
import { PasswordUnlockModal } from '../PasswordUnlockModal';

interface SpreadsheetViewerProps {
  fileName: string;
  sourceBytes: Uint8Array;
  onUnlockStatusChange?: (unlockedInMemory: boolean) => void;
}

const ROW_HEIGHT = 26;
const COL_WIDTH = 132;
const OVERSCAN = 8;

function colIndexToLetter(idx: number): string {
  let n = idx;
  let s = '';
  while (n >= 0) {
    s = String.fromCharCode((n % 26) + 65) + s;
    n = Math.floor(n / 26) - 1;
  }
  return s;
}

/**
 * Offline Client-Side Excel / CSV / ODS Viewer backed by SheetJS with a
 * virtualized row grid so large 10,000+ row workbooks stay responsive at 60fps.
 */
export const SpreadsheetViewer: React.FC<SpreadsheetViewerProps> = ({
  fileName,
  sourceBytes,
  onUnlockStatusChange,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [workbook, setWorkbook] = useState<XLSX.WorkBook | null>(null);
  const [activeSheet, setActiveSheet] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCell, setSelectedCell] = useState<{ r: number; c: number } | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(500);

  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [unlockedInMemory, setUnlockedInMemory] = useState(false);
  const [passwordAttempt, setPasswordAttempt] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    try {
      const wb = XLSX.read(sourceBytes, {
        type: 'array',
        password: passwordAttempt,
        cellFormula: true,
      });
      setWorkbook(wb);
      setActiveSheet(wb.SheetNames[0] ?? '');
      setPasswordNeeded(false);
      setPasswordError(null);
      if (passwordAttempt !== undefined) {
        setUnlockedInMemory(true);
        onUnlockStatusChange?.(true);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/password|encrypt|CFB|ECMA-376/i.test(msg)) {
        setPasswordNeeded(true);
        setPasswordError(
          passwordAttempt !== undefined ? 'Incorrect workbook password. Zero bytes written to disk.' : null
        );
      } else {
        setError(msg || 'Failed to parse workbook offline.');
      }
    }
  }, [onUnlockStatusChange, passwordAttempt, sourceBytes]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const sync = () => setViewportHeight(el.clientHeight || 500);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [workbook]);

  const { rows, maxCols, activeFormula } = useMemo(() => {
    if (!workbook || !activeSheet) {
      return { rows: [] as string[][], maxCols: 0, activeFormula: '' };
    }
    const ws = workbook.Sheets[activeSheet];
    if (!ws) return { rows: [] as string[][], maxCols: 0, activeFormula: '' };
    const matrix = XLSX.utils.sheet_to_json<Array<string | number | boolean | null>>(ws, {
      header: 1,
      defval: '',
    });
    const strRows = matrix.map((r) => r.map((cell) => (cell === null || cell === undefined ? '' : String(cell))));
    const cols = strRows.reduce((m, r) => Math.max(m, r.length), 8);
    let formula = '';
    if (selectedCell) {
      const addr = `${colIndexToLetter(selectedCell.c)}${selectedCell.r + 1}`;
      const cellObj = ws[addr] as XLSX.CellObject | undefined;
      formula = cellObj?.f ? `=${cellObj.f}` : strRows[selectedCell.r]?.[selectedCell.c] ?? '';
    }
    return { rows: strRows, maxCols: Math.min(cols, 80), activeFormula: formula };
  }, [activeSheet, selectedCell, workbook]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows.map((data, origIdx) => ({ data, origIdx }));
    return rows
      .map((data, origIdx) => ({ data, origIdx }))
      .filter((row) => row.data.some((val) => val.toLowerCase().includes(q)));
  }, [rows, searchQuery]);

  const totalHeight = filteredRows.length * ROW_HEIGHT;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const endIdx = Math.min(
    filteredRows.length,
    Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN
  );
  const visibleSlice = filteredRows.slice(startIdx, endIdx);

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
    >
      {/* Toolbar */}
      <div
        className="kinesis-frosted flex h-[42px] shrink-0 items-center justify-between gap-2 border-b px-3"
        style={{ borderColor: 'var(--k-border)' }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Sheet className="h-4 w-4 shrink-0" style={{ color: 'var(--sage)' }} />
          <span className="truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{fileName}</span>
          <span
            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[0.59375rem]"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-surface)', color: 'var(--text-secondary)' }}
          >
            {unlockedInMemory ? <LockOpen className="h-2.5 w-2.5" style={{ color: 'var(--sage)' }} /> : passwordNeeded ? <Lock className="h-2.5 w-2.5" style={{ color: 'var(--terracotta)' }} /> : null}
            {unlockedInMemory ? 'RAM Unlocked' : `${filteredRows.length.toLocaleString()} rows`}
          </span>
        </div>

        <div className="k-glass-input flex h-7 w-[clamp(12rem,18vw,16rem)] items-center gap-1.5 px-2">
          <Search className="h-3 w-3" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setScrollTop(0);
            }}
            placeholder="Filter cells offline…"
            className="w-full bg-transparent text-[0.6875rem] outline-none"
            style={{ color: 'var(--text-primary)' }}
          />
        </div>
      </div>

      {/* Formula / Cell Preview Bar */}
      <div
        className="flex h-[1.75rem] shrink-0 items-center gap-2 border-b px-3 font-mono text-[0.65625rem]"
        style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
      >
        <span className="min-w-[2.75rem] font-semibold" style={{ color: 'var(--text-primary)' }}>
          {selectedCell ? `${colIndexToLetter(selectedCell.c)}${selectedCell.r + 1}` : 'fx'}
        </span>
        <div className="h-3.5 w-[1px]" style={{ backgroundColor: 'var(--border-subtle)' }} />
        <span className="selectable truncate" style={{ color: 'var(--text-secondary)' }}>
          {activeFormula || 'Select a cell to inspect its value or formula'}
        </span>
      </div>

      {/* Virtualized Grid */}
      {error ? (
        <div className="flex flex-1 items-center justify-center p-8 text-xs" style={{ color: 'var(--text-primary)' }}>{error}</div>
      ) : (
        <div
          ref={scrollRef}
          onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
          className="kinesis-scroll relative flex-1 overflow-auto"
          style={{ backgroundColor: 'var(--bg-primary)' }}
        >
          <div style={{ width: 52 + maxCols * COL_WIDTH, minWidth: '100%' }}>
            {/* Sticky column headers */}
            <div
              className="sticky top-0 z-10 flex border-b font-mono text-[0.625rem] font-semibold"
              style={{
                height: ROW_HEIGHT,
                backgroundColor: 'var(--bg-surface)',
                borderColor: 'var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              <div className="flex w-[52px] shrink-0 items-center justify-center border-r" style={{ borderColor: 'var(--border-subtle)' }}>#</div>
              {Array.from({ length: maxCols }).map((_, c) => (
                <div
                  key={c}
                  className="flex shrink-0 items-center justify-center border-r"
                  style={{ width: COL_WIDTH, borderColor: 'var(--border-subtle)' }}
                >
                  {colIndexToLetter(c)}
                </div>
              ))}
            </div>

            {/* Virtualized body container */}
            <div className="relative" style={{ height: totalHeight }}>
              {visibleSlice.map((row, localIdx) => {
                const absIdx = startIdx + localIdx;
                return (
                  <div
                    key={row.origIdx}
                    className="absolute left-0 flex border-b font-mono text-[0.65625rem]"
                    style={{
                      top: absIdx * ROW_HEIGHT,
                      height: ROW_HEIGHT,
                      width: 52 + maxCols * COL_WIDTH,
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div
                      className="flex w-[52px] shrink-0 items-center justify-center border-r tabular-nums"
                      style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)', color: 'var(--text-muted)' }}
                    >
                      {row.origIdx + 1}
                    </div>
                    {Array.from({ length: maxCols }).map((_, c) => {
                      const val = row.data[c] ?? '';
                      const isSel = selectedCell?.r === row.origIdx && selectedCell?.c === c;
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setSelectedCell({ r: row.origIdx, c })}
                          className="truncate border-r px-2 text-left transition-colors hover:bg-[var(--bg-surface)]"
                          style={{
                            width: COL_WIDTH,
                            borderColor: 'var(--border-subtle)',
                            backgroundColor: isSel ? 'var(--sage-tint)' : 'transparent',
                            color: isSel ? 'var(--text-primary)' : 'var(--text-secondary)',
                            boxShadow: isSel ? 'inset 0 0 0 1px var(--sage)' : 'none',
                          }}
                          title={val}
                        >
                          {val}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Sheet selector tabs */}
      {workbook && (
        <div
          className="no-scrollbar flex h-[32px] shrink-0 items-center gap-1 overflow-x-auto border-t px-2"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
        >
          {workbook.SheetNames.map((name) => {
            const active = name === activeSheet;
            return (
              <button
                key={name}
                type="button"
                onClick={() => {
                  setActiveSheet(name);
                  setSelectedCell(null);
                  setScrollTop(0);
                }}
                className={`rounded-full border px-2.5 py-0.5 text-[0.6875rem] font-semibold ${
                  active
                    ? 'border-[var(--sage-border)] bg-[var(--sage-tint)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                }`}
              >
                {name}
              </button>
            );
          })}
        </div>
      )}

      {passwordNeeded && (
        <PasswordUnlockModal
          fileName={fileName}
          fileKind="spreadsheet"
          error={passwordError}
          onUnlock={(pwd) => setPasswordAttempt(pwd)}
          onCancel={() => {
            setPasswordNeeded(false);
            setError('Workbook is password-protected. Unlock in memory to view.');
          }}
        />
      )}
    </div>
  );
};
