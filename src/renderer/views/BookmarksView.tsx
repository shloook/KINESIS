import React, { useMemo, useState } from 'react';
import { Bookmark, Download, ExternalLink, Plus, Search, Trash2, Upload } from 'lucide-react';
import type { Bookmark as BookmarkItem } from '@shared/types';
import { kinesisService } from '@renderer/services/kinesisService';
import { SiteLineIcon } from '@renderer/components/MonoIcons';
import { GlassButton } from '@renderer/components/ui/GlassControls';

interface BookmarksViewProps {
  bookmarks: BookmarkItem[];
  onNavigate: (url: string) => void;
}

export const BookmarksView: React.FC<BookmarksViewProps> = ({ bookmarks, onNavigate }) => {
  const [query, setQuery] = useState('');
  const [selectedFolder, setSelectedFolder] = useState('All');
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newFolder, setNewFolder] = useState('General');
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);

  const folders = useMemo(() => {
    const set = new Set(bookmarks.map((b) => b.folder || 'General'));
    return ['All', ...Array.from(set).sort()];
  }, [bookmarks]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return bookmarks.filter((b) => {
      if (selectedFolder !== 'All' && (b.folder || 'General') !== selectedFolder) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.url.toLowerCase().includes(q) ||
        (b.folder || '').toLowerCase().includes(q)
      );
    });
  }, [bookmarks, query, selectedFolder]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUrl.trim()) return;
    const url = /^https?:\/\//i.test(newUrl.trim()) ? newUrl.trim() : `https://${newUrl.trim()}`;
    await kinesisService.bookmarks.add({
      title: newTitle.trim() || url,
      url,
      folder: newFolder.trim() || 'General',
    });
    setNewTitle('');
    setNewUrl('');
  };

  const handleExport = async () => {
    const json = await kinesisService.bookmarks.exportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kinesis-bookmarks.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = async () => {
    if (!importText.trim()) return;
    try {
      await kinesisService.bookmarks.importJson(importText);
      setImportText('');
      setShowImport(false);
    } catch {
      // toast handled gracefully if invalid
    }
  };

  return (
    <div className="kinesis-scroll h-full w-full overflow-y-auto px-8 py-8" style={{ backgroundColor: 'var(--k-bg-base)' }}>
      <div className="mx-auto box-border w-full max-w-[clamp(44rem,70vw,64rem)]">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-serif-editorial flex items-center gap-2 text-2xl font-normal" style={{ color: 'var(--text-primary)' }}>
              <Bookmark className="h-5 w-5" style={{ color: 'var(--terracotta)' }} />
              Bookmarks
            </h1>
            <p className="mt-1 text-xs" style={{ color: 'var(--k-text-muted)' }}>
              {bookmarks.length} saved links persisted locally in Kinesis atomic storage.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <GlassButton size="sm" onClick={() => setShowImport((v) => !v)} className="!rounded-full">
              <Upload className="h-3.5 w-3.5" />
              Import JSON
            </GlassButton>
            <GlassButton size="sm" onClick={() => void handleExport()} className="!rounded-full">
              <Download className="h-3.5 w-3.5" />
              Export
            </GlassButton>
          </div>
        </div>

        {showImport && (
          <div className="kinesis-card mb-5 box-border w-full rounded-[var(--radius-card)] px-4 py-3">
            <textarea
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              rows={4}
              placeholder='Paste exported Kinesis JSON or [{"title":"Docs","url":"https://..."}]'
              className="k-glass-input box-border w-full rounded-[var(--radius-card)] p-3 font-mono text-xs"
            />
            <div className="mt-2.5 flex justify-end gap-2">
              <GlassButton size="sm" onClick={() => setShowImport(false)} className="!rounded-full">
                Cancel
              </GlassButton>
              <GlassButton variant="primary" size="sm" onClick={() => void handleImport()} className="!rounded-full">
                Import Bookmarks
              </GlassButton>
            </div>
          </div>
        )}

        {/* Add bookmark bar — unified width, box-sizing, padding, and border-radius matching bookmark cards */}
        <form
          onSubmit={handleAdd}
          className="kinesis-card mb-5 box-border grid w-full grid-cols-1 gap-2.5 rounded-[var(--radius-card)] px-4 py-3 sm:grid-cols-12"
        >
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Title"
            className="k-glass-input box-border rounded-full px-3.5 py-2 text-xs sm:col-span-3"
          />
          <input
            type="text"
            required
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="https://example.com"
            className="k-glass-input box-border rounded-full px-3.5 py-2 text-xs sm:col-span-5"
          />
          <input
            type="text"
            value={newFolder}
            onChange={(e) => setNewFolder(e.target.value)}
            placeholder="Folder"
            className="k-glass-input box-border rounded-full px-3.5 py-2 text-xs sm:col-span-2"
          />
          <GlassButton type="submit" variant="primary" size="sm" className="!h-auto !rounded-full py-2 sm:col-span-2">
            <Plus className="h-3.5 w-3.5" />
            Add
          </GlassButton>
        </form>

        {/* Search + folder filters */}
        <div className="mb-4 box-border flex w-full flex-wrap items-center gap-2">
          <div className="k-glass-input flex min-w-[13.75rem] flex-1 items-center gap-2 rounded-full px-3.5 py-2">
            <Search className="h-3.5 w-3.5" style={{ color: 'var(--k-text-muted)' }} />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter bookmarks…"
              className="w-full bg-transparent text-xs outline-none"
              style={{ color: 'var(--k-text-primary)' }}
            />
          </div>
          {folders.map((folder) => (
            <GlassButton
              key={folder}
              size="sm"
              variant={selectedFolder === folder ? 'primary' : 'secondary'}
              onClick={() => setSelectedFolder(folder)}
              className="!rounded-full"
            >
              {folder}
            </GlassButton>
          ))}
        </div>

        {/* List */}
        <div className="box-border w-full space-y-2.5">
          {filtered.map((bm) => (
            <div
              key={bm.id}
              className="kinesis-card box-border flex w-full items-center justify-between gap-3 rounded-[var(--radius-card)] px-4 py-3"
            >
              <button
                type="button"
                onClick={() => onNavigate(bm.url)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-full text-left"
              >
                <div
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full"
                  style={{ color: 'var(--text-primary)' }}
                >
                  <SiteLineIcon url={bm.url} className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium" style={{ color: 'var(--k-text-primary)' }}>
                    {bm.title}
                  </div>
                  <div className="truncate text-[11px]" style={{ color: 'var(--k-text-muted)' }}>
                    {bm.url}
                  </div>
                </div>
              </button>
              <span
                className="shrink-0 rounded-full px-3 py-0.5 text-[0.625rem]"
                style={{ backgroundColor: 'var(--k-bg-elevated)', color: 'var(--k-text-muted)' }}
              >
                {bm.folder}
              </span>
              <GlassButton
                size="sm"
                onClick={() => onNavigate(bm.url)}
                className="!h-8 !w-8 !rounded-full !p-0"
                title="Open"
              >
                <ExternalLink className="h-3.5 w-3.5" />
              </GlassButton>
              <GlassButton
                variant="danger"
                size="sm"
                onClick={() => void kinesisService.bookmarks.delete(bm.id)}
                className="!h-8 !w-8 !rounded-full !p-0"
                title="Delete"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </GlassButton>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="kinesis-card box-border w-full rounded-[var(--radius-card)] py-12 text-center text-xs" style={{ color: 'var(--k-text-muted)' }}>
              No bookmarks match your filter.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
