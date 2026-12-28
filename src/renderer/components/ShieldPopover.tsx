import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Fingerprint, Shield, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { ShieldStats, Tab } from '@shared/types';
import { INTERNAL_ROUTES, extractHost, isInternalUrl } from '@shared/urls';
import { kinesisService } from '@renderer/services/kinesisService';
import {
  GlassButton,
  GlassSwitch,
  GlassToggleChip,
} from '@renderer/components/ui/GlassControls';

export type ShieldPopoverPlacement = 'sidebar-right' | 'below-end';

interface ShieldPopoverProps {
  shield: ShieldStats;
  activeTab: Tab;
  anchorEl: HTMLElement | null;
  placement?: ShieldPopoverPlacement;
  layoutKey?: string;
  onClose: () => void;
  onOpenDashboard: (url: string) => void;
}

const VIEWPORT_MARGIN = 12;
const ANCHOR_GAP = 10;

export const ShieldPopover: React.FC<ShieldPopoverProps> = ({
  shield,
  activeTab,
  anchorEl,
  placement = 'sidebar-right',
  layoutKey,
  onClose,
  onOpenDashboard,
}) => {
  const host = isInternalUrl(activeTab.url) ? '' : extractHost(activeTab.url);
  const siteAllowlisted = host ? shield.allowlist.includes(host) : false;
  const panelRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number; ready: boolean }>({
    left: VIEWPORT_MARGIN,
    top: VIEWPORT_MARGIN,
    ready: false,
  });

  const updatePosition = useCallback(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const panelRect = panel.getBoundingClientRect();
    const popW = panelRect.width || Math.min(352, vw - VIEWPORT_MARGIN * 2);
    const popH = Math.min(panelRect.height || 380, vh - VIEWPORT_MARGIN * 2);

    let desiredLeft = VIEWPORT_MARGIN;
    let desiredTop = vh - popH - VIEWPORT_MARGIN;

    if (anchorEl && anchorEl.isConnected) {
      const rect = anchorEl.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        if (placement === 'below-end') {
          desiredLeft = rect.right - popW;
          desiredTop = rect.bottom + 8;
        } else {
          // Beside the left sidebar Shield button, bottom-aligned with it.
          desiredLeft = rect.right + ANCHOR_GAP;
          desiredTop = rect.bottom - popH;
        }
      }
    }

    const maxLeft = Math.max(VIEWPORT_MARGIN, vw - popW - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, vh - popH - VIEWPORT_MARGIN);
    const left = Math.min(Math.max(VIEWPORT_MARGIN, Math.round(desiredLeft)), Math.round(maxLeft));
    const top = Math.min(Math.max(VIEWPORT_MARGIN, Math.round(desiredTop)), Math.round(maxTop));

    setCoords((prev) =>
      prev.left === left && prev.top === top && prev.ready ? prev : { left, top, ready: true }
    );
  }, [anchorEl, placement]);

  useLayoutEffect(() => {
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updatePosition) : null;
    if (ro) {
      if (panelRef.current) ro.observe(panelRef.current);
      if (anchorEl && anchorEl.isConnected) ro.observe(anchorEl);
    }

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
      ro?.disconnect();
    };
  }, [updatePosition, anchorEl, layoutKey, host]);

  const content = (
    <div
      className="fixed inset-0 z-50"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        style={{
          position: 'fixed',
          left: `${coords.left}px`,
          top: `${coords.top}px`,
          maxWidth: 'calc(100vw - 24px)',
          maxHeight: 'calc(100vh - 24px)',
          overflowY: 'auto',
          visibility: coords.ready ? 'visible' : 'hidden',
        }}
        className="k-glass-surface k-glass-surface--elevated kinesis-pop w-[clamp(18rem,22vw,22rem)] p-4"
      >
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-7 w-7 items-center justify-center"
              style={{
                color: shield.enabled ? 'var(--k-success-ink)' : 'var(--k-warning-ink)',
              }}
            >
              {shield.enabled ? <ShieldCheck className="h-4.5 w-4.5" /> : <ShieldAlert className="h-4.5 w-4.5" />}
            </div>
            <div>
              <div className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Kinesis Privacy Shield
              </div>
              <div className="text-[0.65625rem]" style={{ color: 'var(--text-muted)' }}>
                {shield.enabled ? 'Protected · active interception' : 'Paused globally'}
              </div>
            </div>
          </div>

          <GlassToggleChip
            label={shield.enabled ? 'ON' : 'OFF'}
            checked={shield.enabled}
            onChange={(next) => void kinesisService.shield.updateConfig({ enabled: next })}
          />
        </div>

        {host && (
          <div
            className="mb-3 flex items-center justify-between rounded-[var(--radius-card)] border px-3 py-2"
            style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-surface)' }}
          >
            <div className="min-w-0">
              <div className="truncate text-xs font-medium" style={{ color: 'var(--k-text-primary)' }}>
                {host}
              </div>
              <div className="text-[10px]" style={{ color: 'var(--k-text-muted)' }}>
                {siteAllowlisted ? 'Shields bypassed on this site' : `${activeTab.blockedCount} blocked on this tab`}
              </div>
            </div>
            <GlassButton
              size="sm"
              onClick={() => void kinesisService.shield.toggleDomainAllowlist(host)}
              className="shrink-0"
            >
              {siteAllowlisted ? 'Re-enable' : 'Allow'}
            </GlassButton>
          </div>
        )}

        <div className="mb-3 grid grid-cols-2 gap-2">
          <StatTile label="Ads" value={shield.byCategory.ad} color="var(--k-success-ink)" />
          <StatTile label="Trackers" value={shield.byCategory.tracker} color="var(--k-warning-ink)" />
          <StatTile label="Telemetry" value={shield.byCategory.telemetry} color="var(--text-secondary)" />
          <StatTile
            label="Fingerprint"
            value={shield.byCategory.fingerprint}
            color="var(--k-success-ink)"
            icon={<Fingerprint className="h-3 w-3" />}
          />
        </div>

        <div className="mb-3 space-y-1.5">
          <GlassSwitch
            compact
            label="Ad & script blocker"
            checked={shield.blockAds}
            onChange={(v) => void kinesisService.shield.updateConfig({ blockAds: v })}
          />
          <GlassSwitch
            compact
            label="Cross-site trackers & UTM strip"
            checked={shield.blockTrackers}
            onChange={(v) => void kinesisService.shield.updateConfig({ blockTrackers: v })}
          />
          <GlassSwitch
            compact
            label="Telemetry endpoints"
            checked={shield.blockTelemetry}
            onChange={(v) => void kinesisService.shield.updateConfig({ blockTelemetry: v })}
          />
          <GlassSwitch
            compact
            label="Canvas / WebGL / Audio shield"
            checked={shield.fingerprintProtection}
            onChange={(v) => void kinesisService.shield.updateConfig({ fingerprintProtection: v })}
          />
        </div>

        <GlassButton
          onClick={() => {
            onClose();
            onOpenDashboard(INTERNAL_ROUTES.privacy.url);
          }}
          className="w-full"
        >
          <Shield className="h-3.5 w-3.5" style={{ color: 'var(--k-success)' }} />
          Open Full Shield Dashboard
          <ExternalLink className="h-3 w-3 opacity-60" />
        </GlassButton>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};

function StatTile({
  label,
  value,
  color,
  icon,
}: {
  label: string;
  value: number;
  color: string;
  icon?: React.ReactNode;
}) {
  return (
    <div
      className="rounded-[var(--radius-card)] border px-3 py-2"
      style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-surface)' }}
    >
      <div className="flex items-center justify-between text-[0.65625rem]" style={{ color: 'var(--k-text-muted)' }}>
        <span>{label}</span>
        {icon}
      </div>
      <div className="mt-0.5 font-mono text-base font-semibold tabular-nums" style={{ color }}>
        {value.toLocaleString()}
      </div>
    </div>
  );
}
