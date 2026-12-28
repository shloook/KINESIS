import React from 'react';
import type { Bookmark as BookmarkItem } from '@shared/types';
import { INTERNAL_ROUTES } from '@shared/urls';
import { NavBrandIcon, SiteLineIcon } from './MonoIcons';

interface BookmarkBarProps {
  bookmarks: BookmarkItem[];
  onNavigate: (url: string) => void;
  onOpenRoute: (url: string) => void;
}

export const BookmarkBar: React.FC<BookmarkBarProps> = ({ bookmarks, onNavigate, onOpenRoute }) => {
  return (
    <div
      className="kinesis-frosted no-scrollbar flex h-[1.75rem] w-full shrink-0 items-center gap-0.5 overflow-x-auto border-b px-2"
      style={{ borderColor: 'var(--k-border)' }}
    >
      {bookmarks.slice(0, 12).map((bm) => (
        <button
          key={bm.id}
          type="button"
          onClick={() => onNavigate(bm.url)}
          title={`${bm.title} — ${bm.url}`}
          className="flex h-[1.25rem] shrink-0 items-center gap-1.5 rounded-full px-2 text-[0.65625rem] font-medium transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <SiteLineIcon url={bm.url} className="h-3.5 w-3.5 shrink-0" />
          <span className="max-w-[7.5rem] truncate">{bm.title}</span>
        </button>
      ))}

      <div className="mx-1 h-3 w-[1px] shrink-0" style={{ backgroundColor: 'var(--border-subtle)' }} />

      <BarShortcut label="Docs" icon={<NavBrandIcon kind="docs" className="h-3.5 w-3.5" />} onClick={() => onOpenRoute(INTERNAL_ROUTES.docs.url)} />
      <BarShortcut label="Autofill" icon={<NavBrandIcon kind="autofill" className="h-3.5 w-3.5" />} onClick={() => onOpenRoute(INTERNAL_ROUTES.autofill.url)} />
      <BarShortcut label="Memory" icon={<NavBrandIcon kind="memory" className="h-3.5 w-3.5" />} onClick={() => onOpenRoute(INTERNAL_ROUTES.memory.url)} />
      <BarShortcut label="Saved" icon={<NavBrandIcon kind="saved" className="h-3.5 w-3.5" />} onClick={() => onOpenRoute(INTERNAL_ROUTES.bookmarks.url)} />
      <BarShortcut label="History" icon={<NavBrandIcon kind="history" className="h-3.5 w-3.5" />} onClick={() => onOpenRoute(INTERNAL_ROUTES.history.url)} />
      <BarShortcut label="Downloads" icon={<NavBrandIcon kind="downloads" className="h-3.5 w-3.5" />} onClick={() => onOpenRoute(INTERNAL_ROUTES.downloads.url)} />
      <BarShortcut label="Shield" icon={<NavBrandIcon kind="shield" className="h-3.5 w-3.5" />} onClick={() => onOpenRoute(INTERNAL_ROUTES.privacy.url)} />
      <BarShortcut label="Hub" icon={<NavBrandIcon kind="hub" className="h-3.5 w-3.5" />} onClick={() => onOpenRoute(INTERNAL_ROUTES.plugins.url)} />
    </div>
  );
};

function BarShortcut({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-[1.25rem] shrink-0 items-center gap-1 rounded-full px-2 text-[0.625rem] font-semibold transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
      style={{ color: 'var(--text-secondary)' }}
    >
      {icon}
      {label}
    </button>
  );
}
