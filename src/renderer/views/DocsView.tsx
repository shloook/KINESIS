import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileText,
  FolderOpen,
  Lock,
  LockOpen,
  Plus,
  Search,
  Sheet,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { LibraryDocument } from '@shared/features';
import { kinesisService } from '@renderer/services/kinesisService';
import { formatBytes } from '@renderer/lib/fuzzy';
import { PdfViewer } from '@renderer/components/viewers/PdfViewer';
import { SpreadsheetViewer } from '@renderer/components/viewers/SpreadsheetViewer';
import { GlassButton } from '@renderer/components/ui/GlassControls';

export const DocsView: React.FC<{ initialDocId?: string }> = ({ initialDocId }) => {
  const [docs, setDocs] = useState<LibraryDocument[]>([]);
  const [query, setQuery] = useState('');
  const [activeTag, setActiveTag] = useState('All');
  const [activeDoc, setActiveDoc] = useState<LibraryDocument | null>(null);
  const [activeBytes, setActiveBytes] = useState<Uint8Array | null>(null);
  const [tagDraft, setTagDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const reloadList = useCallback(async () => {
    const list = await kinesisService.docs.list();
    setDocs(list);
  }, []);

  useEffect(() => {
    void reloadList().then(() => undefined);
    return () => {
      // Zero-fill active in-memory bytes on unmount
      setActiveBytes((prev) => {
        prev?.fill(0);
        return null;
      });
    };
  }, [reloadList]);

  useEffect(() => {
    if (!initialDocId) return;
    if (activeDoc?.id === initialDocId) return;
    const match = docs.find((d) => d.id === initialDocId);
    if (match) {
      void openDocument(match);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDocId, docs]);

  const tags = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const d of docs) for (const t of d.tags) set.add(t);
    return Array.from(set);
  }, [docs]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs.filter((d) => {
      if (activeTag !== 'All' && !d.tags.includes(activeTag)) return false;
      if (!q) return true;
      return d.name.toLowerCase().includes(q) || d.tags.some((t) => t.toLowerCase().includes(q));
    });
  }, [activeTag, docs, query]);

  const openDocument = async (doc: LibraryDocument) => {
    setError(null);
    if (doc.kind === 'pdf') {
      // Stream PDFs in 64 KB byte ranges via Web Worker — never lock full file in renderer RAM.
      setActiveBytes((prev) => {
        prev?.fill(0);
        return null;
      });
      setActiveDoc(doc);
      return;
    }
    const res = await kinesisService.docs.readBuffer(doc.id);
    if (!res.ok || !res.bytes || !res.doc) {
      setError(res.error ?? 'Failed to open document.');
      return;
    }
    setActiveBytes((prev) => {
      prev?.fill(0);
      return res.bytes!;
    });
    setActiveDoc(res.doc);
    await reloadList();
  };

  const handleAddFile = async () => {
    setError(null);
    const res = await kinesisService.docs.pickAndAdd();
    if (res.cancelled) return;
    if (!res.ok || !res.doc) {
      setError(res.error ?? 'Could not open local document.');
      return;
    }
    if (res.doc.kind === 'pdf') {
      setActiveBytes((prev) => {
        prev?.fill(0);
        return null;
      });
      setActiveDoc(res.doc);
      await reloadList();
      return;
    }
    if (!res.bytes) {
      setError('Could not load workbook bytes.');
      return;
    }
    setActiveBytes((prev) => {
      prev?.fill(0);
      return res.bytes!;
    });
    setActiveDoc(res.doc);
    await reloadList();
  };

  const closeActive = () => {
    setActiveBytes((prev) => {
      prev?.fill(0);
      return null;
    });
    setActiveDoc(null);
  };

  return (
    <div
      className="flex h-full w-full overflow-hidden"
      style={{ backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)' }}
    >
      {/* Offline Library Sidebar Drawer */}
      <aside
        className="kinesis-frosted flex h-full w-[clamp(16rem,20vw,20rem)] shrink-0 flex-col border-r"
        style={{ borderColor: 'var(--glass-border-color)' }}
      >
        <div className="flex items-center justify-between border-b px-3.5 py-3" style={{ borderColor: 'var(--k-border)' }}>
          <div>
            <h1 className="font-serif-editorial text-sm font-medium" style={{ color: 'var(--text-primary)' }}>Document Library</h1>
            <p className="font-mono text-[0.59375rem]" style={{ color: 'var(--text-muted)' }}>100% offline · RAM decryption</p>
          </div>
          <button
            type="button"
            onClick={() => void handleAddFile()}
            className="k-btn k-btn-primary h-7 px-2.5 text-[11px]"
          >
            <FolderOpen className="h-3 w-3" />
            Open
          </button>
        </div>

        <div className="space-y-2 border-b p-3" style={{ borderColor: 'var(--k-border)' }}>
          <div className="k-glass-input flex h-8 items-center gap-2 rounded-full px-3">
            <Search className="h-3.5 w-3.5" style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name or tag…"
              className="w-full bg-transparent text-[0.71875rem] outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
          </div>
          <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto">
            {tags.map((tag) => {
              const active = tag === activeTag;
              return (
                <GlassButton
                  key={tag}
                  size="sm"
                  variant={active ? 'primary' : 'secondary'}
                  onClick={() => setActiveTag(tag)}
                  className="!h-6 shrink-0 !rounded-full !px-2.5 !text-[10px]"
                >
                  {tag}
                </GlassButton>
              );
            })}
          </div>
        </div>

        {error && (
          <div
            className="mx-3 mt-2 rounded-[var(--radius-control)] border px-3 py-1.5 text-[0.65625rem]"
            style={{ borderColor: 'var(--terracotta-border)', backgroundColor: 'var(--terracotta-tint)', color: 'var(--k-danger-ink)' }}
          >
            {error}
          </div>
        )}

        <div className="kinesis-scroll flex-1 space-y-1.5 overflow-y-auto p-3">
          {filtered.length === 0 ? (
            <div className="rounded-[var(--radius-card)] border border-dashed p-5 text-center" style={{ borderColor: 'var(--border-strong)' }}>
              <FileText className="mx-auto mb-2 h-6 w-6" style={{ color: 'var(--text-muted)' }} />
              <p className="text-[0.6875rem] font-medium" style={{ color: 'var(--text-primary)' }}>No local documents yet</p>
              <p className="mt-1 text-[0.625rem]" style={{ color: 'var(--text-muted)' }}>
                Open any PDF, XLSX, XLS, CSV, or ODS file offline. Zero bytes are uploaded or stored unencrypted.
              </p>
            </div>
          ) : (
            filtered.map((doc) => {
              const isSelected = activeDoc?.id === doc.id;
              return (
                <div
                  key={doc.id}
                  onClick={() => void openDocument(doc)}
                  className="kinesis-card kinesis-card--interactive cursor-pointer rounded-[var(--radius-card)] p-3"
                  style={{
                    borderColor: isSelected ? 'var(--sage)' : 'var(--border-subtle)',
                    backgroundColor: isSelected ? 'var(--sage-tint)' : undefined,
                  }}
                >
                  <div className="flex items-start gap-2">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full" style={{ color: 'var(--text-primary)' }}>
                      {doc.kind === 'pdf' ? <FileText className="h-3.5 w-3.5" /> : <Sheet className="h-3.5 w-3.5" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[0.71875rem] font-semibold" style={{ color: 'var(--text-primary)' }}>{doc.name}</span>
                        {doc.locked ? (
                          <Lock className="h-3 w-3 shrink-0" style={{ color: 'var(--terracotta)' }} aria-label="Encrypted" />
                        ) : (
                          <LockOpen className="h-3 w-3 shrink-0" style={{ color: 'var(--sage)' }} aria-label="Unlocked" />
                        )}
                      </div>
                      <div className="font-mono text-[0.59375rem]" style={{ color: 'var(--text-muted)' }}>
                        {doc.kind.toUpperCase()} · {formatBytes(doc.sizeBytes)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={async (e) => {
                        e.stopPropagation();
                        const next = await kinesisService.docs.remove(doc.id);
                        setDocs(next);
                        if (activeDoc?.id === doc.id) closeActive();
                      }}
                      title="Remove from library (source file untouched)"
                      className="rounded-full p-1 transition-colors hover:bg-[var(--bg-surface-hover)]"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>

                  <div className="mt-2 flex flex-wrap gap-1">
                    {doc.tags.map((t) => (
                      <span
                        key={t}
                        className="rounded-full border px-2 py-0.5 font-mono text-[0.5625rem]"
                        style={{ borderColor: 'var(--sage-border)', backgroundColor: 'var(--sage-tint)', color: 'var(--text-secondary)' }}
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Quick tag editor for active document */}
        {activeDoc && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const clean = tagDraft.trim();
              if (!clean) return;
              const next = await kinesisService.docs.updateTags(activeDoc.id, [...activeDoc.tags, clean]);
              setDocs(next);
              setActiveDoc(next.find((d) => d.id === activeDoc.id) ?? activeDoc);
              setTagDraft('');
            }}
            className="flex items-center gap-1.5 border-t p-2.5"
            style={{ borderColor: 'var(--k-border)' }}
          >
            <Tag className="h-3 w-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
            <input
              type="text"
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              placeholder="Add tag…"
              className="min-w-0 flex-1 bg-transparent text-[0.6875rem] outline-none"
              style={{ color: 'var(--text-primary)' }}
            />
            <button type="submit" className="k-btn h-6 w-6 !p-0">
              <Plus className="h-3 w-3" />
            </button>
            <button type="button" onClick={closeActive} title="Close & wipe RAM buffer" className="k-btn h-6 w-6 !p-0">
              <X className="h-3 w-3" />
            </button>
          </form>
        )}
      </aside>

      {/* Main Embedded Offline Viewer */}
      <div
        className="flex min-w-0 flex-1 flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-primary)' }}
      >
        {activeDoc ? (
          activeDoc.kind === 'pdf' ? (
            <PdfViewer
              key={activeDoc.id}
              docId={activeDoc.id}
              fileName={activeDoc.name}
              totalBytes={activeDoc.sizeBytes}
              onUnlockStatusChange={(unlocked) => {
                if (unlocked) {
                  void kinesisService.docs.setLocked(activeDoc.id, false).then(setDocs);
                }
              }}
            />
          ) : activeBytes ? (
            <SpreadsheetViewer
              key={activeDoc.id}
              fileName={activeDoc.name}
              sourceBytes={activeBytes}
              onUnlockStatusChange={(unlocked) => {
                if (unlocked) {
                  void kinesisService.docs.setLocked(activeDoc.id, false).then(setDocs);
                }
              }}
            />
          ) : null
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center p-10 text-center">
            <div className="kinesis-card max-w-md rounded-[var(--radius-panel)] p-8">
              <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center">
                <FileText className="h-7 w-7" style={{ color: 'var(--accent-primary)' }} />
              </div>
              <h2 className="font-serif-editorial text-lg font-normal" style={{ color: 'var(--text-primary)' }}>Offline PDF & Excel Workspace</h2>
              <p className="mt-2 text-xs leading-relaxed" style={{ color: 'var(--text-muted)' }}>
                Client-side PDF.js and virtualized SheetJS engines run completely inside Kinesis tabs with zero internet transmission and RAM-only password unlocking.
              </p>
              <button
                type="button"
                onClick={() => void handleAddFile()}
                className="k-btn k-btn-primary mt-5 px-5 py-2.5 text-xs"
              >
                <FolderOpen className="h-4 w-4" />
                Open Local PDF or Workbook
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
