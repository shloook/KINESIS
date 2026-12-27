import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Globe,
  GripVertical,
  Pin,
  Plus,
  Settings,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Tab, Workspace } from '@shared/types';
import { getInternalRoute, isInternalUrl } from '@shared/urls';
import { KinesisMark, NavBrandIcon, SiteLineIcon } from './MonoIcons';
import { useHoverGlow } from '@renderer/hooks/useHoverGlow';
import { cn } from '@renderer/lib/cn';

interface TabStripProps {
  mode: 'horizontal' | 'vertical';
  tabs: Tab[];
  activeTabId: string | null;
  workspace: Workspace;
  onActivate: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onCreate: () => void;
  onTogglePin: (tabId: string) => void;
  onToggleMute: (tabId: string) => void;
  onReorder: (tabId: string, toIndex: number) => void;
}

/**
 * Minimal tab chrome icon — strictly NO star/bookmark icons inside tabs.
 */
function TabIcon({ tab }: { tab: Tab }) {
  if (tab.loading) {
    return (
      <span
        className="h-3 w-3 shrink-0 animate-spin rounded-full border-[1.5px] border-t-transparent"
        style={{ borderColor: 'var(--k-teal-light)', borderTopColor: 'transparent' }}
      />
    );
  }
  if (isInternalUrl(tab.url)) {
    const route = getInternalRoute(tab.url);
    const cls = 'h-3.5 w-3.5 shrink-0';
    if (route === 'docs') return <NavBrandIcon kind="docs" className={cls} />;
    if (route === 'autofill') return <NavBrandIcon kind="autofill" className={cls} />;
    if (route === 'memory') return <NavBrandIcon kind="memory" className={cls} />;
    if (route === 'bookmarks') return <NavBrandIcon kind="saved" className={cls} />;
    if (route === 'history') return <NavBrandIcon kind="history" className={cls} />;
    if (route === 'plugins') return <NavBrandIcon kind="hub" className={cls} />;
    if (route === 'privacy') return <NavBrandIcon kind="shield" className={cls} />;
    if (route === 'settings') return <Settings className="h-3 w-3 shrink-0" style={{ color: 'var(--text-secondary)' }} />;
    return <KinesisMark className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-primary)' }} />;
  }
  if (tab.favicon) {
    return (
      <img
        src={tab.favicon}
        alt=""
        className="h-3.5 w-3.5 shrink-0 rounded-sm object-contain"
        onError={(e) => {
          (e.currentTarget as HTMLImageElement).style.display = 'none';
        }}
      />
    );
  }
  return tab.url ? <SiteLineIcon url={tab.url} className="h-3 w-3 shrink-0 opacity-75" /> : <Globe className="h-3 w-3 shrink-0 opacity-65" />;
}

export const TabStrip: React.FC<TabStripProps> = ({
  mode,
  tabs,
  activeTabId,
  workspace,
  onActivate,
  onClose,
  onCreate,
  onTogglePin,
  onToggleMute,
  onReorder,
}) => {
  const [dragTabId, setDragTabId] = useState<string | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [closingIds, setClosingIds] = useState<Set<string>>(() => new Set());

  const stripRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  const tabRefs = useRef<Map<string, HTMLElement>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const closeTimersRef = useRef<Map<string, number>>(new Map());
  const glow = useHoverGlow<HTMLElement>();

  const registerTabEl = useCallback(
    (tabId: string) => (el: HTMLElement | null) => {
      if (el) tabRefs.current.set(tabId, el);
      else tabRefs.current.delete(tabId);
    },
    []
  );

  const syncActivePill = useCallback(() => {
    const activeEl = activeTabId ? tabRefs.current.get(activeTabId) : undefined;
    const pill = pillRef.current;
    if (!pill) return;
    if (!activeEl) {
      pill.style.opacity = '0';
      return;
    }
    pill.style.opacity = '1';
    pill.style.width = `${activeEl.offsetWidth}px`;
    pill.style.height = `${activeEl.offsetHeight}px`;
    pill.style.transform = `translate3d(${activeEl.offsetLeft}px, ${activeEl.offsetTop}px, 0)`;
  }, [activeTabId]);

  useLayoutEffect(() => {
    const nextRects = new Map<string, DOMRect>();
    for (const [id, el] of tabRefs.current) {
      const rect = el.getBoundingClientRect();
      nextRects.set(id, rect);
      const prev = prevRectsRef.current.get(id);
      if (prev && (Math.abs(prev.left - rect.left) > 0.5 || Math.abs(prev.top - rect.top) > 0.5)) {
        const dx = prev.left - rect.left;
        const dy = prev.top - rect.top;
        el.style.transition = 'none';
        el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        void el.offsetWidth;
        el.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.transform = 'translate3d(0, 0, 0)';
      }
    }
    prevRectsRef.current = nextRects;
    syncActivePill();
  }, [tabs, activeTabId, mode, syncActivePill]);

  useEffect(() => {
    const container = stripRef.current;
    if (!container) return;
    const ro = new ResizeObserver(syncActivePill);
    ro.observe(container);
    window.addEventListener('resize', syncActivePill);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncActivePill);
    };
  }, [syncActivePill]);

  useEffect(() => {
    const timers = closeTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, []);

  const requestClose = useCallback(
    (tabId: string) => {
      if (closeTimersRef.current.has(tabId)) return;
      setClosingIds((prev) => {
        const next = new Set(prev);
        next.add(tabId);
        return next;
      });
      const timer = window.setTimeout(() => {
        closeTimersRef.current.delete(tabId);
        setClosingIds((prev) => {
          const next = new Set(prev);
          next.delete(tabId);
          return next;
        });
        onClose(tabId);
      }, 140);
      closeTimersRef.current.set(tabId, timer);
    },
    [onClose]
  );

  const handleDragStart = (e: React.DragEvent, tabId: string) => {
    setDragTabId(tabId);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/kinesis-tab-id', tabId);
  };

  const handleDragOver = (e: React.DragEvent, idx: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dropIndex !== idx) setDropIndex(idx);
  };

  const handleDrop = (e: React.DragEvent, targetIdx: number) => {
    e.preventDefault();
    const id = dragTabId || e.dataTransfer.getData('text/kinesis-tab-id');
    if (id) onReorder(id, targetIdx);
    setDragTabId(null);
    setDropIndex(null);
  };

  const handleDragEnd = () => {
    setDragTabId(null);
    setDropIndex(null);
  };

  if (mode === 'vertical') {
    const pinnedTabs = tabs.filter((t) => t.pinned);
    const regularTabs = tabs.filter((t) => !t.pinned);

    return (
      <aside
        className="kinesis-frosted flex h-full w-[224px] shrink-0 flex-col border-r"
        style={{ borderColor: 'var(--k-border)' }}
      >
        <div
          className="flex items-center justify-between border-b px-2.5 py-2"
          style={{ borderColor: 'var(--k-border)' }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: workspace.color }} />
            <div className="min-w-0">
              <div className="truncate text-[11.5px] font-semibold" style={{ color: 'var(--k-text-primary)' }}>
                {workspace.name}
              </div>
              <div className="truncate font-mono text-[9.5px]" style={{ color: 'var(--k-text-muted)' }}>
                {workspace.partition}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCreate}
            title="New Tab (Ctrl/Cmd+T)"
            className="k-nav-btn shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>

        <div ref={stripRef} className="k-tab-strip kinesis-scroll relative flex-1 overflow-y-auto px-2 py-2">
          <span ref={pillRef} className="k-tab-active-pill" style={{ opacity: 0 }} aria-hidden="true" />
          {pinnedTabs.length > 0 && (
            <div className="mb-2 grid grid-cols-4 gap-1">
              {pinnedTabs.map((tab, idx) => {
                const isActive = tab.id === activeTabId;
                return (
                  <button
                    key={tab.id}
                    ref={registerTabEl(tab.id)}
                    type="button"
                    draggable
                    data-closing={closingIds.has(tab.id) ? 'true' : 'false'}
                    onDragStart={(e) => handleDragStart(e, tab.id)}
                    onDragOver={(e) => handleDragOver(e, idx)}
                    onDrop={(e) => handleDrop(e, idx)}
                    onDragEnd={handleDragEnd}
                    onPointerMove={glow.onPointerMove}
                    onClick={() => onActivate(tab.id)}
                    onAuxClick={(e) => {
                      if (e.button === 1) requestClose(tab.id);
                    }}
                    onDoubleClick={() => onTogglePin(tab.id)}
                    title={`${tab.title} (Double-click to unpin)`}
                    className={cn(
                      'k-tab-item k-glow-surface relative flex h-7 items-center justify-center overflow-hidden rounded-full border',
                      isActive ? 'border-transparent' : 'kinesis-tab-pill-idle',
                      dropIndex === idx && dragTabId !== tab.id && 'border-[var(--accent-primary)]'
                    )}
                  >
                    <TabIcon tab={tab} />
                    {tab.loading && (
                      <span className="kinesis-tab-indicator absolute inset-x-1 bottom-0 h-[2px] rounded-full" />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex flex-col gap-1">
            {regularTabs.map((tab, offset) => {
              const idx = pinnedTabs.length + offset;
              const isActive = tab.id === activeTabId;
              const isDropTarget = dropIndex === idx && dragTabId !== tab.id;
              return (
                <div
                  key={tab.id}
                  ref={registerTabEl(tab.id)}
                  draggable
                  data-closing={closingIds.has(tab.id) ? 'true' : 'false'}
                  onDragStart={(e) => handleDragStart(e, tab.id)}
                  onDragOver={(e) => handleDragOver(e, idx)}
                  onDrop={(e) => handleDrop(e, idx)}
                  onDragEnd={handleDragEnd}
                  onPointerMove={glow.onPointerMove}
                  onClick={() => onActivate(tab.id)}
                  onAuxClick={(e) => {
                    if (e.button === 1) requestClose(tab.id);
                  }}
                  onDoubleClick={() => onTogglePin(tab.id)}
                  className={cn(
                    'k-tab-item k-glow-surface group relative flex h-[1.875rem] cursor-pointer items-center gap-1.5 overflow-hidden rounded-full border px-2 text-[0.71875rem]',
                    isActive ? 'border-transparent' : 'kinesis-tab-pill-idle',
                    dragTabId === tab.id && 'opacity-40',
                    isDropTarget && 'border-[var(--accent-primary)]'
                  )}
                  style={{
                    color: isActive ? 'var(--k-text-primary)' : 'var(--k-text-secondary)',
                  }}
                >
                  <GripVertical className="h-3 w-3 shrink-0 cursor-grab opacity-0 transition-opacity group-hover:opacity-45" />
                  <TabIcon tab={tab} />
                  <span className="min-w-0 flex-1 truncate font-medium">{tab.title || 'New Tab'}</span>
                  {(tab.audible || tab.muted) && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleMute(tab.id);
                      }}
                      title={tab.muted ? 'Unmute tab' : 'Mute tab'}
                      className="rounded-full p-0.5 opacity-80 hover:bg-[var(--bg-surface-hover)] hover:opacity-100"
                    >
                      {tab.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      requestClose(tab.id);
                    }}
                    title="Close tab"
                    className={cn(
                      'rounded-full p-0.5 transition-opacity hover:bg-[var(--bg-surface-hover)]',
                      isActive ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-85'
                    )}
                  >
                    <X className="h-3 w-3" />
                  </button>
                  {tab.loading && (
                    <span className="kinesis-tab-indicator absolute inset-x-3 bottom-0 h-[2px] rounded-full" />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="border-t p-2" style={{ borderColor: 'var(--k-border)' }}>
          <button
            type="button"
            onClick={onCreate}
            className="flex h-7 w-full items-center justify-center gap-1.5 rounded-full border border-dashed text-[11px] font-medium transition-colors hover:border-[var(--k-accent-light)] hover:bg-[var(--k-bg-surface)]"
            style={{ borderColor: 'var(--k-border)', color: 'var(--k-text-secondary)' }}
          >
            <Plus className="h-3 w-3" />
            New Tab
          </button>
        </div>
      </aside>
    );
  }

  // Floating glassmorphic pill horizontal tab strip (ZERO star icons)
  return (
    <div
      ref={stripRef}
      className="k-tab-strip app-no-drag no-scrollbar relative flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5 pr-1"
    >
      <span ref={pillRef} className="k-tab-active-pill" style={{ opacity: 0 }} aria-hidden="true" />
      {tabs.map((tab, idx) => {
        const isActive = tab.id === activeTabId;
        const isDropTarget = dropIndex === idx && dragTabId !== tab.id;
        return (
          <div
            key={tab.id}
            ref={registerTabEl(tab.id)}
            draggable
            data-closing={closingIds.has(tab.id) ? 'true' : 'false'}
            onDragStart={(e) => handleDragStart(e, tab.id)}
            onDragOver={(e) => handleDragOver(e, idx)}
            onDrop={(e) => handleDrop(e, idx)}
            onDragEnd={handleDragEnd}
            onPointerMove={glow.onPointerMove}
            onClick={() => onActivate(tab.id)}
            onAuxClick={(e) => {
              if (e.button === 1) requestClose(tab.id);
            }}
            onDoubleClick={() => onTogglePin(tab.id)}
            title={tab.title}
            className={cn(
              'k-tab-item k-glow-surface group relative flex h-[1.625rem] shrink-0 cursor-pointer items-center gap-1.5 overflow-hidden rounded-full border px-2.5 text-xs',
              isActive ? 'border-transparent' : 'kinesis-tab-pill-idle',
              tab.pinned ? 'w-8 justify-center px-0' : 'min-w-[7.25rem] max-w-[13rem] flex-1',
              dragTabId === tab.id && 'opacity-40',
              isDropTarget && 'border-[var(--accent-primary)]'
            )}
            style={{
              color: isActive ? 'var(--k-text-primary)' : 'var(--k-text-secondary)',
            }}
          >
            <TabIcon tab={tab} />

            {!tab.pinned && (
              <>
                <span className="min-w-0 flex-1 truncate text-[0.6875rem] font-medium tracking-[-0.005em]">
                  {tab.title || 'New Tab'}
                </span>
                {(tab.audible || tab.muted) && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleMute(tab.id);
                    }}
                    title={tab.muted ? 'Unmute tab' : 'Mute tab'}
                    className="rounded-full p-0.5 opacity-75 hover:bg-[var(--bg-surface-hover)] hover:opacity-100"
                  >
                    {tab.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePin(tab.id);
                  }}
                  title="Pin tab"
                  className="hidden rounded-full p-0.5 opacity-40 hover:bg-[var(--bg-surface-hover)] hover:opacity-100 group-hover:flex"
                >
                  <Pin className="h-2.5 w-2.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    requestClose(tab.id);
                  }}
                  title="Close tab"
                  className={cn(
                    'flex rounded-full p-0.5 transition-opacity hover:bg-[var(--bg-surface-hover)]',
                    isActive ? 'opacity-65 hover:opacity-100' : 'opacity-0 group-hover:opacity-85'
                  )}
                >
                  <X className="h-3 w-3" />
                </button>
              </>
            )}

            {/* Subtle loading progress bar along the bottom edge */}
            {tab.loading && (
              <div className="pointer-events-none absolute right-2 bottom-0 left-2 h-[2px] overflow-hidden rounded-full" style={{ backgroundColor: 'var(--border-subtle)' }}>
                <div className="kinesis-loading-bar kinesis-tab-indicator h-full w-1/2 rounded-full" />
              </div>
            )}
          </div>
        );
      })}

      <button
        type="button"
        onClick={onCreate}
        title="New Tab (Ctrl/Cmd+T)"
        className="k-nav-btn shrink-0"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
