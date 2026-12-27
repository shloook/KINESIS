import '../polyfills/uint8ToHex';
import React, { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  AlertCircle,
  ExternalLink,
  FileDown,
  Loader2,
  Printer,
  RotateCcw,
  X,
} from 'lucide-react';
import type {
  PrintJobOptions,
  PrintMarginPreset,
  PrintPaperSize,
  PrinterInfoLite,
} from '@shared/ipc';
import { kinesisService } from '@renderer/services/kinesisService';
import {
  GlassButton,
  GlassSegmentedControl,
  GlassSwitch,
} from '@renderer/components/ui/GlassControls';

const SAVE_PDF_DEST = '__kinesis_save_pdf__';
const PAPER_SIZES: PrintPaperSize[] = ['A4', 'Letter', 'Legal', 'Tabloid', 'A3', 'A5'];
const MARGIN_OPTIONS: Array<{ value: PrintMarginPreset; label: string }> = [
  { value: 'default', label: 'Default' },
  { value: 'none', label: 'None' },
  { value: 'minimum', label: 'Minimum' },
  { value: 'custom', label: 'Custom' },
];

interface PrintModalProps {
  tabId: string;
  pageTitle: string;
  onClose: () => void;
}

/**
 * Chrome-style theme-preserving Print Preview dialog.
 * Supports Portrait (Vertical) / Landscape (Horizontal), Printer Destination / Save as PDF,
 * Paper Size, Margins, Scale, Copies, Page Range, Color / Grayscale, Background Graphics,
 * Headers & Footers, and live pdf.js preview rendered through Electron's printToPDF.
 */
export const PrintModal: React.FC<PrintModalProps> = ({ tabId, pageTitle, onClose }) => {
  const [printers, setPrinters] = useState<PrinterInfoLite[]>([]);
  const [destination, setDestination] = useState<string>(SAVE_PDF_DEST);
  const [options, setOptions] = useState<PrintJobOptions>({
    landscape: false,
    pageSize: 'A4',
    marginPreset: 'default',
    customMarginInches: 0.4,
    scalePercent: 100,
    printBackground: true,
    displayHeaderFooter: false,
    color: true,
    pageRanges: '',
    copies: 1,
    deviceName: '',
  });
  const [pageRangeMode, setPageRangeMode] = useState<'all' | 'custom'>('all');

  const [previewBytes, setPreviewBytes] = useState<Uint8Array | null>(null);
  const [previewLoading, setPreviewLoading] = useState(true);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);

  const previewScrollRef = useRef<HTMLDivElement>(null);

  // Discover OS printers on open
  useEffect(() => {
    let active = true;
    void kinesisService.print.getPrinters().then((list) => {
      if (!active) return;
      setPrinters(list);
      const def = list.find((p) => p.isDefault) ?? list[0];
      if (def) {
        setDestination(def.name);
        setOptions((prev) => ({ ...prev, deviceName: def.name }));
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Re-render live PDF preview whenever layout/page options change (debounced)
  useEffect(() => {
    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);

    const timer = window.setTimeout(() => {
      const reqOpts: Partial<PrintJobOptions> = {
        ...options,
        pageRanges: pageRangeMode === 'custom' ? options.pageRanges : '',
      };
      void kinesisService.print.previewPdf(tabId, reqOpts).then((res) => {
        if (cancelled) return;
        if (!res.ok || !res.bytes) {
          setPreviewError(res.error ?? 'Could not generate print preview.');
          setPreviewBytes(null);
          setNumPages(0);
        } else {
          setPreviewBytes(res.bytes);
        }
        setPreviewLoading(false);
      }).catch((err: unknown) => {
        if (cancelled) return;
        setPreviewError(err instanceof Error ? err.message : String(err));
        setPreviewLoading(false);
      });
    }, 180);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    tabId,
    options.landscape,
    options.pageSize,
    options.marginPreset,
    options.customMarginInches,
    options.scalePercent,
    options.printBackground,
    options.displayHeaderFooter,
    options.color,
    options.pageRanges,
    pageRangeMode,
    refreshToken,
  ]);

  // Render preview PDF pages via Kinesis's polyfilled pdf.worker.ts
  useEffect(() => {
    const container = previewScrollRef.current;
    if (!container) return;
    container.replaceChildren();
    if (!previewBytes || previewBytes.byteLength === 0) return;

    let cancelled = false;
    let dedicatedWorker: Worker | null = null;
    let pdfWorker: pdfjsLib.PDFWorker | null = null;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    const renderPages = async () => {
      try {
        dedicatedWorker = new Worker(new URL('../workers/pdf.worker.ts', import.meta.url), {
          type: 'module',
        });
        pdfWorker = pdfjsLib.PDFWorker.create({ port: dedicatedWorker });
        loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(previewBytes),
          worker: pdfWorker,
          useSystemFonts: true,
        });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          pdfWorker.destroy();
          dedicatedWorker.terminate();
          return;
        }
        setNumPages(doc.numPages);

        const maxPreviewPages = Math.min(doc.numPages, 24);
        const availWidth = Math.max(300, container.clientWidth - 64);
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        for (let pageNum = 1; pageNum <= maxPreviewPages; pageNum++) {
          if (cancelled) break;
          const page = await doc.getPage(pageNum);
          if (cancelled) {
            page.cleanup();
            break;
          }
          const baseVp = page.getViewport({ scale: 1 });
          const cssScale = Math.min(1.4, availWidth / Math.max(1, baseVp.width));
          const vp = page.getViewport({ scale: cssScale });

          const card = document.createElement('div');
          card.className = 'print-preview-sheet';
          card.style.width = `${Math.round(vp.width)}px`;
          card.style.height = `${Math.round(vp.height)}px`;
          card.style.position = 'relative';
          card.style.flexShrink = '0';
          card.style.borderRadius = '6px';
          card.style.overflow = 'hidden';
          card.style.border = '1px solid var(--border-strong)';
          card.style.backgroundColor = options.printBackground ? 'var(--bg-primary)' : '#FFFFFF';
          card.style.boxShadow = '0 6px 20px rgba(0, 0, 0, 0.26)';

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(vp.width * dpr));
          canvas.height = Math.max(1, Math.round(vp.height * dpr));
          canvas.style.width = '100%';
          canvas.style.height = '100%';
          canvas.style.display = 'block';
          if (!options.color) {
            canvas.style.filter = 'grayscale(100%)';
          }
          card.appendChild(canvas);
          container.appendChild(card);

          const ctx = canvas.getContext('2d');
          if (ctx) {
            await page.render({
              canvasContext: ctx,
              canvas,
              viewport: page.getViewport({ scale: cssScale * dpr }),
            }).promise;
          }
          page.cleanup();
        }
      } catch (err) {
        if (!cancelled) {
          setPreviewError(err instanceof Error ? err.message : 'Failed to display PDF preview.');
        }
      }
    };

    void renderPages();

    return () => {
      cancelled = true;
      if (loadingTask) void loadingTask.destroy();
      if (pdfWorker) pdfWorker.destroy();
      if (dedicatedWorker) dedicatedWorker.terminate();
    };
  }, [options.color, options.printBackground, previewBytes]);

  const buildActiveJobOptions = (): PrintJobOptions => ({
    ...options,
    pageRanges: pageRangeMode === 'custom' ? options.pageRanges : '',
    deviceName: destination === SAVE_PDF_DEST ? '' : destination,
  });

  const handlePrimarySubmit = async () => {
    setSubmitting(true);
    setActionError(null);
    const job = buildActiveJobOptions();
    try {
      if (destination === SAVE_PDF_DEST) {
        const res = await kinesisService.tabs.printToPDF(tabId, job);
        if (res.ok) {
          onClose();
          return;
        }
        if (!res.cancelled && res.error) setActionError(res.error);
      } else {
        const res = await kinesisService.print.execute(tabId, job);
        if (res.ok || res.cancelled) {
          onClose();
          return;
        }
        setActionError(
          `${res.error ?? 'Native print dialog failed.'} You can use "System Preview…" or "Save as PDF" below.`
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenSystemPreview = async () => {
    setSubmitting(true);
    setActionError(null);
    try {
      const res = await kinesisService.print.openSystemPdf(tabId, buildActiveJobOptions());
      if (res.ok) {
        onClose();
      } else {
        setActionError(res.error ?? 'Could not open system print preview.');
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-kinesis-no-print="true"
      className="fixed inset-0 z-[140] flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--k-modal-backdrop)' }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Print Preview"
        className="kinesis-pop flex h-[min(88vh,48rem)] w-[min(94vw,68rem)] overflow-hidden rounded-[var(--radius-panel)] border"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          borderColor: 'var(--border-strong)',
          boxShadow: 'var(--shadow-popover)',
          color: 'var(--text-primary)',
        }}
      >
        {/* Left Pane: Live Theme-Accurate PDF Preview */}
        <div
          className="relative flex min-w-0 flex-1 flex-col overflow-hidden border-r"
          style={{
            backgroundColor: 'var(--bg-primary)',
            borderColor: 'var(--border-subtle)',
          }}
        >
          <div
            className="flex h-11 shrink-0 items-center justify-between border-b px-4"
            style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
          >
            <div className="flex min-w-0 items-center gap-2">
              <Printer className="h-4 w-4 shrink-0" style={{ color: 'var(--accent-primary)' }} />
              <span className="truncate text-xs font-semibold">{pageTitle || 'Print Preview'}</span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span
                className="font-mono text-[0.65625rem]"
                style={{ color: 'var(--text-muted)' }}
              >
                {previewLoading
                  ? 'Rendering…'
                  : numPages > 0
                    ? `${numPages} ${numPages === 1 ? 'sheet' : 'sheets'} · ${options.landscape ? 'Landscape' : 'Portrait'}`
                    : 'No preview'}
              </span>
              <button
                type="button"
                title="Refresh preview"
                onClick={() => setRefreshToken((n) => n + 1)}
                className="k-nav-btn h-6 w-6"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div
            ref={previewScrollRef}
            className="kinesis-scroll flex flex-1 flex-col items-center gap-5 overflow-y-auto p-6"
          />

          {previewLoading && (
            <div
              className="pointer-events-none absolute inset-x-0 top-11 bottom-0 flex items-center justify-center"
              style={{ backgroundColor: 'color-mix(in srgb, var(--bg-primary) 72%, transparent)' }}
            >
              <div
                className="flex items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-medium"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-primary)',
                }}
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: 'var(--accent-primary)' }} />
                Preparing theme-accurate preview…
              </div>
            </div>
          )}

          {previewError && !previewLoading && (
            <div className="pointer-events-none absolute inset-x-0 top-11 bottom-0 flex items-center justify-center p-6">
              <div
                className="pointer-events-auto max-w-sm rounded-[var(--radius-card)] border p-4 text-center"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  borderColor: 'var(--k-danger)',
                }}
              >
                <AlertCircle className="mx-auto mb-2 h-5 w-5" style={{ color: 'var(--k-danger-ink)' }} />
                <p className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
                  Preview unavailable
                </p>
                <p className="mt-1 font-mono text-[0.65625rem]" style={{ color: 'var(--text-muted)' }}>
                  {previewError}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Right Pane: Chrome-Style Print Settings */}
        <aside className="flex w-[19.5rem] shrink-0 flex-col">
          <div
            className="flex h-11 shrink-0 items-center justify-between border-b px-4"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <h2 className="text-sm font-semibold">Print</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close print dialog"
              className="k-nav-btn h-7 w-7"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="kinesis-scroll flex-1 space-y-4 overflow-y-auto p-4">
            {/* Destination */}
            <FieldBlock label="Destination">
              <select
                value={destination}
                onChange={(e) => {
                  const val = e.target.value;
                  setDestination(val);
                  setOptions((prev) => ({
                    ...prev,
                    deviceName: val === SAVE_PDF_DEST ? '' : val,
                  }));
                }}
                className="k-glass-input w-full px-2.5 py-2 text-xs font-medium"
              >
                {printers.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.displayName}{p.isDefault ? ' (Default)' : ''}
                  </option>
                ))}
                <option value={SAVE_PDF_DEST}>Save as PDF</option>
              </select>
            </FieldBlock>

            {/* Layout / Orientation (Vertical Portrait / Horizontal Landscape) */}
            <FieldBlock label="Layout">
              <GlassSegmentedControl
                ariaLabel="Print Orientation"
                value={options.landscape ? 'landscape' : 'portrait'}
                options={[
                  { value: 'portrait', label: 'Portrait' },
                  { value: 'landscape', label: 'Landscape' },
                ]}
                onChange={(val) =>
                  setOptions((prev) => ({ ...prev, landscape: val === 'landscape' }))
                }
              />
            </FieldBlock>

            {/* Pages */}
            <FieldBlock label="Pages">
              <div className="space-y-2">
                <GlassSegmentedControl
                  ariaLabel="Pages to Print"
                  value={pageRangeMode}
                  options={[
                    { value: 'all', label: 'All' },
                    { value: 'custom', label: 'Custom' },
                  ]}
                  onChange={setPageRangeMode}
                />
                {pageRangeMode === 'custom' && (
                  <input
                    type="text"
                    value={options.pageRanges}
                    onChange={(e) =>
                      setOptions((prev) => ({ ...prev, pageRanges: e.target.value }))
                    }
                    placeholder="e.g. 1-3, 5"
                    className="k-glass-input w-full px-2.5 py-1.5 font-mono text-xs"
                  />
                )}
              </div>
            </FieldBlock>

            {/* Copies (for physical printers) */}
            {destination !== SAVE_PDF_DEST && (
              <FieldBlock label="Copies">
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={options.copies}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      copies: Math.max(1, Math.min(99, parseInt(e.target.value, 10) || 1)),
                    }))
                  }
                  className="k-glass-input w-24 px-2.5 py-1.5 font-mono text-xs"
                />
              </FieldBlock>
            )}

            {/* Color */}
            <FieldBlock label="Color">
              <GlassSegmentedControl
                ariaLabel="Print Color Mode"
                value={options.color ? 'color' : 'bw'}
                options={[
                  { value: 'color', label: 'Color' },
                  { value: 'bw', label: 'Black & white' },
                ]}
                onChange={(val) => setOptions((prev) => ({ ...prev, color: val === 'color' }))}
              />
            </FieldBlock>

            {/* Paper Size */}
            <FieldBlock label="Paper size">
              <select
                value={options.pageSize}
                onChange={(e) =>
                  setOptions((prev) => ({
                    ...prev,
                    pageSize: e.target.value as PrintPaperSize,
                  }))
                }
                className="k-glass-input w-full px-2.5 py-2 text-xs font-medium"
              >
                {PAPER_SIZES.map((sz) => (
                  <option key={sz} value={sz}>
                    {sz}
                  </option>
                ))}
              </select>
            </FieldBlock>

            {/* Margins */}
            <FieldBlock label="Margins">
              <div className="space-y-2">
                <select
                  value={options.marginPreset}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      marginPreset: e.target.value as PrintMarginPreset,
                    }))
                  }
                  className="k-glass-input w-full px-2.5 py-2 text-xs font-medium"
                >
                  {MARGIN_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
                {options.marginPreset === 'custom' && (
                  <div className="flex items-center justify-between gap-2 text-[0.6875rem]">
                    <span style={{ color: 'var(--text-secondary)' }}>Uniform (inches)</span>
                    <input
                      type="number"
                      min={0}
                      max={2}
                      step={0.1}
                      value={options.customMarginInches}
                      onChange={(e) =>
                        setOptions((prev) => ({
                          ...prev,
                          customMarginInches: Math.max(0, Math.min(2, Number(e.target.value) || 0)),
                        }))
                      }
                      className="k-glass-input w-20 px-2 py-1 font-mono text-xs"
                    />
                  </div>
                )}
              </div>
            </FieldBlock>

            {/* Scale */}
            <FieldBlock label={`Scale (${options.scalePercent}%)`}>
              <input
                type="range"
                min={50}
                max={200}
                step={5}
                value={options.scalePercent}
                onChange={(e) =>
                  setOptions((prev) => ({
                    ...prev,
                    scalePercent: Number(e.target.value),
                  }))
                }
                className="w-full accent-[var(--accent-primary)]"
              />
            </FieldBlock>

            {/* Toggles */}
            <div className="space-y-2 border-t pt-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <GlassSwitch
                compact
                label="Background graphics"
                checked={options.printBackground}
                onChange={(next) =>
                  setOptions((prev) => ({ ...prev, printBackground: next }))
                }
              />
              <GlassSwitch
                compact
                label="Headers and footers"
                checked={options.displayHeaderFooter}
                onChange={(next) =>
                  setOptions((prev) => ({ ...prev, displayHeaderFooter: next }))
                }
              />
            </div>

            {actionError && (
              <div
                className="rounded-[var(--radius-input)] border px-3 py-2 text-[0.6875rem] leading-snug"
                style={{
                  borderColor: 'var(--k-danger)',
                  backgroundColor: 'color-mix(in srgb, var(--k-danger) 12%, transparent)',
                  color: 'var(--k-danger-ink)',
                }}
              >
                {actionError}
              </div>
            )}

            <GlassButton
              size="sm"
              disabled={submitting}
              onClick={() => void handleOpenSystemPreview()}
              className="w-full justify-center"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open in System Preview…
            </GlassButton>
          </div>

          <div
            className="flex shrink-0 items-center justify-end gap-2 border-t px-4 py-3"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <GlassButton size="sm" onClick={onClose}>
              Cancel
            </GlassButton>
            <GlassButton
              variant="primary"
              size="sm"
              disabled={submitting}
              onClick={() => void handlePrimarySubmit()}
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : destination === SAVE_PDF_DEST ? (
                <FileDown className="h-3.5 w-3.5" />
              ) : (
                <Printer className="h-3.5 w-3.5" />
              )}
              {destination === SAVE_PDF_DEST ? 'Save as PDF' : 'Print'}
            </GlassButton>
          </div>
        </aside>
      </div>
    </div>
  );
};

function FieldBlock({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div
        className="text-[0.6875rem] font-semibold tracking-wide uppercase"
        style={{ color: 'var(--text-muted)' }}
      >
        {label}
      </div>
      {children}
    </div>
  );
}
