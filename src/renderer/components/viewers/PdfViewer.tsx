import '../../polyfills/uint8ToHex';
import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileText,
  Lock,
  LockOpen,
  RotateCcw,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import { kinesisService } from '@renderer/services/kinesisService';
import { PasswordUnlockModal } from '../PasswordUnlockModal';

const STREAM_CHUNK_BYTES = 65536; // 64 KB byte-range chunks
const DEFAULT_BUFFER_RADIUS = 2; // Active canvas window: centerPage ± 2 (max 5 canvases in DOM)

interface PdfViewerProps {
  docId?: string;
  fileName: string;
  totalBytes?: number;
  sourceBytes?: Uint8Array;
  onUnlockStatusChange?: (unlockedInMemory: boolean) => void;
}

class PdfErrorBoundary extends Component<
  { children: React.ReactNode; fileName: string },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; fileName: string }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: unknown) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error),
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full items-center justify-center p-8" style={{ backgroundColor: 'var(--bg-primary)' }}>
          <div className="k-glass-surface max-w-md p-6 text-center">
            <AlertTriangle className="mx-auto mb-3 h-7 w-7" style={{ color: 'var(--terracotta)' }} />
            <h3 className="font-serif-editorial text-base font-medium" style={{ color: 'var(--text-primary)' }}>PDF Viewer Error ({this.props.fileName})</h3>
            <p className="mt-2 font-mono text-[0.6875rem]" style={{ color: 'var(--text-muted)' }}>{this.state.message}</p>
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="k-btn k-btn-primary mt-4 px-4 py-1.5 text-xs"
            >
              Retry Render
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Custom PDFDataRangeTransport backed by main-process fs.readSync byte chunks.
 * Streams only the byte ranges required by the active viewport & PDF cross-reference.
 */
class KinesisPdfRangeTransport extends pdfjsLib.PDFDataRangeTransport {
  private destroyed = false;

  constructor(
    private readonly docId: string,
    length: number,
    initialData: Uint8Array | null
  ) {
    super(length, initialData, false);
  }

  requestDataRange(begin: number, end: number): void {
    if (this.destroyed) return;
    void kinesisService.docs.readChunk(this.docId, begin, end).then((res) => {
      if (this.destroyed) return;
      if (res.ok && res.chunk) {
        this.onDataRange(begin, res.chunk);
      } else {
        this.onDataRange(begin, new Uint8Array(0));
      }
    });
  }

  abort(): void {
    this.destroyed = true;
  }
}

function createPolyfilledPdfWorker(): Worker {
  return new Worker(new URL('../../workers/pdf.worker.ts', import.meta.url), {
    type: 'module',
  });
}

interface PageBox {
  width: number;
  height: number;
}

interface PdfPageSlotProps {
  pdfDoc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  active: boolean;
  box: PageBox;
  onMeasure: (pageNumber: number, box: PageBox) => void;
  registerNode: (pageNumber: number, el: HTMLDivElement | null) => void;
}

const PdfPageSlot: React.FC<PdfPageSlotProps> = React.memo(
  ({ pdfDoc, pageNumber, scale, active, box, onMeasure, registerNode }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
      if (!active) {
        // Explicit DOM/GPU canvas buffer release when page leaves active window
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        return;
      }

      let cancelled = false;
      let renderTask: pdfjsLib.RenderTask | null = null;
      let pageProxy: pdfjsLib.PDFPageProxy | null = null;

      void pdfDoc
        .getPage(pageNumber)
        .then((page) => {
          pageProxy = page;
          if (cancelled) {
            page.cleanup();
            return;
          }
          const viewport = page.getViewport({ scale });
          onMeasure(pageNumber, {
            width: Math.round(viewport.width),
            height: Math.round(viewport.height),
          });

          const canvas = canvasRef.current;
          if (!canvas) return;
          const dpr = window.devicePixelRatio || 1;
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = `${viewport.width}px`;
          canvas.style.height = `${viewport.height}px`;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;

          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, viewport.width, viewport.height);
          renderTask = page.render({ canvasContext: ctx, viewport, canvas });
          return renderTask.promise;
        })
        .catch(() => {
          // Cancellation or unmounted slot
        });

      return () => {
        cancelled = true;
        renderTask?.cancel();
        if (pageProxy) {
          try {
            pageProxy.cleanup();
          } catch {
            // ignore
          }
        }
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      };
    }, [active, onMeasure, pageNumber, pdfDoc, scale]);

    return (
      <div
        ref={(el) => registerNode(pageNumber, el)}
        data-page-number={pageNumber}
        className="relative flex shrink-0 items-center justify-center overflow-hidden rounded border bg-white"
        style={{
          width: `${box.width}px`,
          height: `${box.height}px`,
          borderColor: 'rgba(0, 0, 0, 0.12)',
          boxShadow: '0 8px 28px rgba(0, 0, 0, 0.14)',
        }}
      >
        {active ? (
          <canvas ref={canvasRef} className="block bg-white" />
        ) : (
          <span className="font-mono text-[11px] text-[#71717A]">Page {pageNumber}</span>
        )}
      </div>
    );
  }
);

const PdfViewerInner: React.FC<PdfViewerProps> = ({
  docId,
  fileName,
  totalBytes,
  sourceBytes,
  onUnlockStatusChange,
}) => {
  const scrollRef = useRef<HTMLDivElement>(null);
  const slotNodesRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const onUnlockRef = useRef(onUnlockStatusChange);
  onUnlockRef.current = onUnlockStatusChange;

  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [centerPage, setCenterPage] = useState(1);
  const [numPages, setNumPages] = useState(0);
  const [scale, setScale] = useState(1.2);
  const [bufferRadius, setBufferRadius] = useState(DEFAULT_BUFFER_RADIUS);
  const [defaultBox, setDefaultBox] = useState<PageBox>({ width: 734, height: 950 });
  const [pageBoxes, setPageBoxes] = useState<Record<number, PageBox>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [passwordNeeded, setPasswordNeeded] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [unlockedInMemory, setUnlockedInMemory] = useState(false);
  const [passwordAttempt, setPasswordAttempt] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;
    let dedicatedWorker: Worker | null = null;
    let pdfWorker: pdfjsLib.PDFWorker | null = null;
    let transport: KinesisPdfRangeTransport | null = null;

    const load = async () => {
      setLoading(true);
      setError(null);
      setPageBoxes({});
      try {
        dedicatedWorker = createPolyfilledPdfWorker();
        pdfWorker = pdfjsLib.PDFWorker.create({ port: dedicatedWorker });

        if (docId) {
          const initialEnd = Math.min(STREAM_CHUNK_BYTES, Math.max(STREAM_CHUNK_BYTES, totalBytes ?? STREAM_CHUNK_BYTES));
          const first = await kinesisService.docs.readChunk(docId, 0, initialEnd);
          if (cancelled) return;
          if (!first.ok || !first.chunk || !first.totalBytes) {
            throw new Error(first.error ?? 'Failed to open PDF byte stream.');
          }
          transport = new KinesisPdfRangeTransport(docId, first.totalBytes, first.chunk);
          loadingTask = pdfjsLib.getDocument({
            range: transport,
            rangeChunkSize: STREAM_CHUNK_BYTES,
            disableAutoFetch: true,
            disableStream: true,
            password: passwordAttempt,
            worker: pdfWorker,
            useSystemFonts: true,
          });
        } else if (sourceBytes) {
          const dataCopy = new Uint8Array(sourceBytes);
          loadingTask = pdfjsLib.getDocument({
            data: dataCopy,
            password: passwordAttempt,
            worker: pdfWorker,
            useSystemFonts: true,
          });
        } else {
          throw new Error('No PDF source provided.');
        }

        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy();
          transport?.abort();
          pdfWorker.destroy();
          dedicatedWorker.terminate();
          return;
        }

        // Probe page 1 dimensions for accurate placeholder sizing across all pages
        try {
          const p1 = await doc.getPage(1);
          const vp1 = p1.getViewport({ scale });
          setDefaultBox({ width: Math.round(vp1.width), height: Math.round(vp1.height) });
          p1.cleanup();
        } catch {
          // keep default A4 aspect placeholder
        }

        setPdfDoc(doc);
        setNumPages(doc.numPages);
        setCenterPage(1);
        setPasswordNeeded(false);
        setPasswordError(null);
        if (passwordAttempt !== undefined) {
          setUnlockedInMemory(true);
          onUnlockRef.current?.(true);
        }
      } catch (err: unknown) {
        if (cancelled) return;
        const e = err as { name?: string; code?: number; message?: string };
        if (e?.name === 'PasswordException') {
          setPasswordNeeded(true);
          setPasswordError(
            e.code === 2 ? 'Incorrect password. Decryption stayed strictly in RAM.' : null
          );
        } else {
          setError(e?.message || 'Failed to parse or stream PDF document offline.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void load();

    return () => {
      cancelled = true;
      transport?.abort();
      if (loadingTask) {
        void loadingTask.destroy();
      }
      if (pdfWorker) {
        pdfWorker.destroy();
      }
      if (dedicatedWorker) {
        dedicatedWorker.terminate();
      }
      setPdfDoc(null);
    };
  }, [docId, passwordAttempt, sourceBytes, totalBytes]);

  // Re-probe page 1 placeholder proportions when zoom scale changes
  useEffect(() => {
    if (!pdfDoc) return;
    let active = true;
    void pdfDoc.getPage(1).then((p1) => {
      if (!active) return;
      const vp = p1.getViewport({ scale });
      setDefaultBox({ width: Math.round(vp.width), height: Math.round(vp.height) });
      setPageBoxes({});
      p1.cleanup();
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [pdfDoc, scale]);

  // Scroll-driven IntersectionObserver updates the active center page without blocking main thread
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || numPages === 0) return;

    const visibleRatios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pageAttr = entry.target.getAttribute('data-page-number');
          const p = pageAttr ? Number(pageAttr) : 0;
          if (!p) continue;
          if (entry.isIntersecting) {
            visibleRatios.set(p, entry.intersectionRatio);
          } else {
            visibleRatios.delete(p);
          }
        }
        let bestPage = 0;
        let bestRatio = -1;
        for (const [p, ratio] of visibleRatios.entries()) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestPage = p;
          }
        }
        if (bestPage > 0) {
          setCenterPage((prev) => (prev === bestPage ? prev : bestPage));
        }
      },
      { root, threshold: [0.05, 0.25, 0.5, 0.75] }
    );

    for (const el of slotNodesRef.current.values()) {
      observer.observe(el);
    }

    return () => {
      observer.disconnect();
    };
  }, [numPages]);

  // Periodic PDF.js internal cache cleanup as active page window moves
  useEffect(() => {
    if (!pdfDoc) return;
    const timer = window.setTimeout(() => {
      try {
        void pdfDoc.cleanup();
      } catch {
        // ignore
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [centerPage, pdfDoc]);

  const handleMeasure = useCallback((pageNumber: number, box: PageBox) => {
    setPageBoxes((prev) => {
      const existing = prev[pageNumber];
      if (existing && existing.width === box.width && existing.height === box.height) {
        return prev;
      }
      return { ...prev, [pageNumber]: box };
    });
  }, []);

  const registerNode = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) {
      slotNodesRef.current.set(pageNumber, el);
    } else {
      slotNodesRef.current.delete(pageNumber);
    }
  }, []);

  const jumpToPage = (target: number) => {
    const clamped = Math.max(1, Math.min(numPages || 1, target));
    setCenterPage(clamped);
    const el = slotNodesRef.current.get(clamped);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const purgeInactiveBuffers = () => {
    setBufferRadius(1);
    if (pdfDoc) {
      try {
        void pdfDoc.cleanup();
      } catch {
        // ignore
      }
    }
    window.setTimeout(() => setBufferRadius(DEFAULT_BUFFER_RADIUS), 400);
  };

  const activeRange = useMemo(() => {
    const min = Math.max(1, centerPage - bufferRadius);
    const max = Math.min(numPages, centerPage + bufferRadius);
    return { min, max, count: numPages > 0 ? max - min + 1 : 0 };
  }, [bufferRadius, centerPage, numPages]);

  const pages = useMemo(() => Array.from({ length: numPages }, (_, i) => i + 1), [numPages]);

  return (
    <div
      className="flex h-full w-full flex-col overflow-hidden"
      style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
    >
      {/* Calm Minimalism PDF Toolbar Shell (native PDF canvas isolation preserved below) */}
      <div
        className="flex h-[2.625rem] shrink-0 items-center justify-between gap-2 border-b px-3"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <FileText className="h-4 w-4 shrink-0" style={{ color: 'var(--sage)' }} />
          <span className="truncate text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>{fileName}</span>
          <span
            className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[0.59375rem]"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            {unlockedInMemory ? (
              <LockOpen className="h-2.5 w-2.5" style={{ color: 'var(--sage)' }} />
            ) : passwordNeeded ? (
              <Lock className="h-2.5 w-2.5" style={{ color: 'var(--terracotta)' }} />
            ) : null}
            {unlockedInMemory
              ? 'RAM Unlocked'
              : numPages > 0
                ? `${activeRange.count}/${numPages} canvases · streamed`
                : `PDF.js v${pdfjsLib.version}`}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={centerPage <= 1}
            onClick={() => jumpToPage(centerPage - 1)}
            className="k-nav-btn"
            title="Previous Page"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[3.75rem] text-center font-mono text-[0.6875rem] font-semibold tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {numPages > 0 ? `${centerPage} / ${numPages}` : '—'}
          </span>
          <button
            type="button"
            disabled={centerPage >= numPages}
            onClick={() => jumpToPage(centerPage + 1)}
            className="k-nav-btn"
            title="Next Page"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          <div className="mx-1 h-4 w-[1px]" style={{ backgroundColor: 'var(--border-subtle)' }} />

          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.5, Math.round((s - 0.15) * 100) / 100))}
            className="k-nav-btn"
            title="Zoom Out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="w-11 text-center font-mono text-[0.65625rem] tabular-nums" style={{ color: 'var(--text-primary)' }}>
            {Math.round(scale * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setScale((s) => Math.min(2.6, Math.round((s + 0.15) * 100) / 100))}
            className="k-nav-btn"
            title="Zoom In"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setScale(1.2)}
            className="k-nav-btn"
            title="Reset Zoom"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={purgeInactiveBuffers}
            className="k-nav-btn"
            title="Purge inactive PDF page buffers"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* UI Interactivity Shield: Isolated Native PDF Content Layer */}
      <div
        ref={scrollRef}
        data-pdf-native="true"
        className="kinesis-scroll flex flex-1 flex-col items-center gap-5 overflow-auto p-6"
        style={{ backgroundColor: '#F4F4F5', colorScheme: 'light', isolation: 'isolate' }}
      >
        {loading && (
          <div className="mt-16 text-xs font-medium text-[#3F3F46]">
            Streaming PDF chunks via Web Worker…
          </div>
        )}
        {error && (
          <div className="k-glass-surface mt-16 max-w-md p-6 text-center">
            <AlertTriangle className="mx-auto mb-2.5 h-6 w-6" style={{ color: 'var(--terracotta)' }} />
            <div className="font-serif-editorial text-sm font-medium" style={{ color: 'var(--text-primary)' }}>Unable to open PDF</div>
            <p className="mt-1.5 font-mono text-[0.6875rem] leading-relaxed" style={{ color: 'var(--text-muted)' }}>{error}</p>
          </div>
        )}
        {!loading && !error && pdfDoc &&
          pages.map((p) => (
            <PdfPageSlot
              key={p}
              pdfDoc={pdfDoc}
              pageNumber={p}
              scale={scale}
              active={p >= activeRange.min && p <= activeRange.max}
              box={pageBoxes[p] ?? defaultBox}
              onMeasure={handleMeasure}
              registerNode={registerNode}
            />
          ))}
      </div>

      {passwordNeeded && (
        <PasswordUnlockModal
          fileName={fileName}
          fileKind="pdf"
          error={passwordError}
          onUnlock={(pwd) => setPasswordAttempt(pwd)}
          onCancel={() => {
            setPasswordNeeded(false);
            setError('Encrypted PDF locked. Enter the password to decrypt in memory.');
          }}
        />
      )}
    </div>
  );
};

export const PdfViewer: React.FC<PdfViewerProps> = (props) => (
  <PdfErrorBoundary fileName={props.fileName}>
    <PdfViewerInner {...props} />
  </PdfErrorBoundary>
);
