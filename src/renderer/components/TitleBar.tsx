import React from 'react';
import { Command, Copy, Minus, PanelLeft, Square, X } from 'lucide-react';
import type { TabLayoutMode, WindowState, Workspace } from '@shared/types';
import { kinesisService } from '@renderer/services/kinesisService';
import { KinesisMark } from './MonoIcons';

interface TitleBarProps {
  windowState: WindowState;
  tabLayout: TabLayoutMode;
  activeWorkspace: Workspace;
  showWorkspaceRail: boolean;
  onToggleWorkspaceRail: () => void;
  onToggleTabLayout: () => void;
  onOpenCommandPalette: () => void;
  children?: React.ReactNode;
}

export const TitleBar: React.FC<TitleBarProps> = ({
  windowState,
  tabLayout,
  activeWorkspace,
  showWorkspaceRail,
  onToggleWorkspaceRail,
  onToggleTabLayout,
  onOpenCommandPalette,
  children,
}) => {
  const isMac = windowState.platform === 'darwin';

  return (
    <header
      className="app-drag kinesis-frosted flex h-[2.375rem] w-full shrink-0 items-center border-b px-2 select-none"
      style={{
        borderColor: 'var(--border-subtle)',
      }}
      onDoubleClick={() => void kinesisService.window.toggleMaximize()}
    >
      {/* Reserve room for native macOS traffic lights */}
      {isMac ? (
        <div className="w-[68px] shrink-0" />
      ) : (
        <div className="app-no-drag mr-2 flex items-center gap-1.5 pl-1">
          <KinesisMark className="h-4.5 w-4.5" style={{ color: 'var(--text-primary)' }} />
          <span
            className="text-[11.5px] font-bold tracking-tight"
            style={{ color: 'var(--k-text-primary)' }}
          >
            Kinesis
          </span>
        </div>
      )}

      {/* Workspace rail toggle & vertical-mode workspace chip */}
      <div className="app-no-drag mr-1.5 flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onToggleWorkspaceRail}
          title="Toggle Workspace Rail"
          data-active={showWorkspaceRail ? 'true' : 'false'}
          className="k-nav-btn"
        >
          <PanelLeft className="h-3.5 w-3.5" />
        </button>

        {tabLayout === 'vertical' && (
          <div
            className="flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium"
            style={{
              borderColor: 'var(--k-border)',
              backgroundColor: 'var(--k-bg-surface)',
              color: 'var(--k-text-secondary)',
            }}
          >
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: activeWorkspace.color }} />
            <span style={{ color: 'var(--k-text-primary)' }}>{activeWorkspace.name}</span>
            <span className="opacity-35">/</span>
            <span className="font-mono text-[10px]" style={{ color: 'var(--k-teal)' }}>
              isolated
            </span>
          </div>
        )}
      </div>

      {/* Horizontal tab strip slot */}
      <div className="flex min-w-0 flex-1 items-center overflow-hidden">{children}</div>

      {/* Right controls */}
      <div className="app-no-drag ml-1.5 flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onToggleTabLayout}
          title={`Switch to ${tabLayout === 'horizontal' ? 'vertical sidebar' : 'horizontal'} tabs (⌘⇧S)`}
          className="flex h-[1.75rem] items-center rounded-full px-2.5 text-[0.65625rem] font-medium transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          style={{ color: 'var(--text-secondary)' }}
        >
          <span className="hidden sm:inline">
            {tabLayout === 'horizontal' ? 'Sidebar' : 'Top Tabs'}
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenCommandPalette}
          title="Command Palette (⌘K / Ctrl+K)"
          className="flex h-[1.75rem] items-center gap-1 rounded-full px-2.5 text-[0.65625rem] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          style={{
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--text-secondary)',
          }}
        >
          <Command className="h-3 w-3" />
          <span className="font-mono text-[10px]">{isMac ? '⌘K' : 'Ctrl+K'}</span>
        </button>

        {!isMac && (
          <div className="ml-1 flex items-center">
            <button
              type="button"
              onClick={() => void kinesisService.window.minimize()}
              title="Minimize"
              className="flex h-[28px] w-8 items-center justify-center rounded transition-colors hover:bg-[var(--k-bg-surface-hover)]"
              style={{ color: 'var(--k-text-secondary)' }}
            >
              <Minus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void kinesisService.window.toggleMaximize()}
              title={windowState.isMaximized ? 'Restore' : 'Maximize'}
              className="flex h-[28px] w-8 items-center justify-center rounded transition-colors hover:bg-[var(--k-bg-surface-hover)]"
              style={{ color: 'var(--k-text-secondary)' }}
            >
              {windowState.isMaximized ? <Copy className="h-3 w-3" /> : <Square className="h-3 w-3" />}
            </button>
            <button
              type="button"
              onClick={() => void kinesisService.window.close()}
              title="Close"
              className="flex h-[28px] w-8 items-center justify-center rounded transition-colors hover:bg-red-500 hover:text-white"
              style={{ color: 'var(--k-text-secondary)' }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
