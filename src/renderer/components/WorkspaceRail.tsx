import React from 'react';
import {
  Briefcase,
  Code2,
  FlaskConical,
  Globe,
  Layers,
  Plus,
  Sparkles,
} from 'lucide-react';
import type { Tab, WhatsAppState, Workspace } from '@shared/types';
import { INTERNAL_ROUTES } from '@shared/urls';
import { NavBrandIcon, WhatsAppIcon } from './MonoIcons';

interface WorkspaceRailProps {
  workspaces: Workspace[];
  activeWorkspaceId: string;
  tabs: Tab[];
  whatsapp: WhatsAppState;
  onSwitch: (workspaceId: string) => void;
  onCreateClick: () => void;
  onToggleWhatsApp: () => void;
  onOpenSettings: (url: string) => void;
  onToggleShieldPopover?: (anchorEl: HTMLElement) => void;
}

export function WorkspaceIcon({ icon, className }: { icon: string; className?: string }) {
  const cls = className ?? 'h-4 w-4';
  switch (icon) {
    case 'code':
      return <Code2 className={cls} strokeWidth={2} />;
    case 'flask':
      return <FlaskConical className={cls} strokeWidth={2} />;
    case 'briefcase':
      return <Briefcase className={cls} strokeWidth={2} />;
    case 'sparkles':
      return <Sparkles className={cls} strokeWidth={2} />;
    case 'layers':
      return <Layers className={cls} strokeWidth={2} />;
    default:
      return <Globe className={cls} strokeWidth={2} />;
  }
}

export const WorkspaceRail: React.FC<WorkspaceRailProps> = ({
  workspaces,
  activeWorkspaceId,
  tabs,
  whatsapp,
  onSwitch,
  onCreateClick,
  onToggleWhatsApp,
  onOpenSettings,
  onToggleShieldPopover,
}) => {
  return (
    <nav
      aria-label="Isolated Workspaces"
      className="kinesis-frosted flex h-full w-[64px] shrink-0 flex-col items-center gap-1.5 border-r py-2"
      style={{
        borderColor: 'var(--k-glass-border)',
      }}
    >
      {/* Borderless dockable workspace icons with legible labels */}
      <div className="flex w-full flex-col items-center gap-1 px-1">
        {workspaces.map((ws) => {
          const isActive = ws.id === activeWorkspaceId;
          const count = tabs.filter((t) => t.workspaceId === ws.id).length;
          return (
            <button
              key={ws.id}
              type="button"
              onClick={() => onSwitch(ws.id)}
              title={`${ws.name} (${count} tabs) · ${ws.partition}`}
              className="k-dock-icon group relative flex w-full flex-col items-center justify-center gap-0.5 rounded-[var(--radius-card)] px-1 py-1.5"
              data-active={isActive ? 'true' : 'false'}
              style={{
                backgroundColor: 'transparent',
                color: isActive ? 'var(--text-primary)' : 'var(--text-secondary)',
              }}
            >
              <span
                className="relative flex h-5 w-5 items-center justify-center"
                style={{ color: isActive ? 'var(--ws-accent)' : 'var(--text-secondary)' }}
              >
                <WorkspaceIcon icon={ws.icon} className="h-4 w-4" />
                <span
                  className="absolute -right-2 -bottom-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-0.5 font-mono text-[8px] font-bold tabular-nums"
                  style={{
                    backgroundColor: 'transparent',
                    color: isActive ? 'var(--ws-accent)' : 'var(--text-muted)',
                  }}
                >
                  {count}
                </span>
              </span>
              <span className="w-full truncate text-center text-[9.5px] font-medium leading-tight">
                {ws.name}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={onCreateClick}
          title="New Isolated Workspace"
          className="k-dock-icon mt-0.5 flex w-full flex-col items-center justify-center gap-0.5 rounded-[var(--radius-card)] px-1 py-1"
          style={{ color: 'var(--text-secondary)' }}
        >
          <Plus className="h-4 w-4" />
          <span className="text-[9px] font-medium leading-tight">New</span>
        </button>
      </div>

      {/* Bottom borderless dockable icons + Official WhatsApp SVG toggle */}
      <div className="mt-auto flex w-full flex-col items-center gap-1 px-1">
        <button
          type="button"
          onClick={onToggleWhatsApp}
          title={`WhatsApp (${whatsapp.open ? 'Open' : 'Hidden'} · ${whatsapp.partition})`}
          className="k-dock-icon relative flex w-full flex-col items-center justify-center gap-0.5 rounded-[var(--radius-card)] px-1 py-1.5"
          data-active={whatsapp.open ? 'true' : 'false'}
          style={{
            backgroundColor: 'transparent',
            color: whatsapp.open ? 'var(--k-success-ink)' : 'var(--text-primary)',
          }}
        >
          <span className="relative flex h-5 w-5 items-center justify-center">
            <WhatsAppIcon className="h-[17px] w-[17px]" />
            {whatsapp.unreadCount > 0 && (
              <span
                className="absolute -top-1 -right-2.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-0.5 font-mono text-[8px] font-bold tabular-nums"
                style={{
                  backgroundColor: 'var(--text-primary)',
                  color: 'var(--bg-primary)',
                }}
              >
                {whatsapp.unreadCount > 99 ? '99+' : whatsapp.unreadCount}
              </span>
            )}
          </span>
          <span className="text-[9px] font-semibold leading-tight" style={{ color: 'var(--text-primary)' }}>
            WhatsApp
          </span>
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings(INTERNAL_ROUTES.docs.url)}
          title="Offline Document Library (kinesis://docs)"
          className="k-dock-icon flex w-full flex-col items-center justify-center gap-0.5 rounded-[var(--radius-card)] px-1 py-1.5"
        >
          <NavBrandIcon kind="docs" className="h-4 w-4" />
          <span className="text-[9px] font-medium leading-tight" style={{ color: 'var(--text-secondary)' }}>
            Docs
          </span>
        </button>
        <button
          type="button"
          onClick={() => onOpenSettings(INTERNAL_ROUTES.memory.url)}
          title="Local Memory Graph (kinesis://memory)"
          className="k-dock-icon flex w-full flex-col items-center justify-center gap-0.5 rounded-[var(--radius-card)] px-1 py-1.5"
        >
          <NavBrandIcon kind="memory" className="h-4 w-4" />
          <span className="text-[9px] font-medium leading-tight" style={{ color: 'var(--text-secondary)' }}>
            Memory
          </span>
        </button>
        <button
          type="button"
          onClick={(e) => {
            if (onToggleShieldPopover) onToggleShieldPopover(e.currentTarget);
            else onOpenSettings(INTERNAL_ROUTES.privacy.url);
          }}
          title="Kinesis Privacy Shield"
          className="k-dock-icon flex w-full flex-col items-center justify-center gap-0.5 rounded-[var(--radius-card)] px-1 py-1.5"
        >
          <NavBrandIcon kind="shield" className="h-4 w-4" />
          <span className="text-[9px] font-medium leading-tight" style={{ color: 'var(--text-secondary)' }}>
            Shield
          </span>
        </button>
      </div>
    </nav>
  );
};
