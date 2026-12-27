import React from 'react';
import { ExternalLink, Fingerprint, Shield, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { ShieldStats, Tab } from '@shared/types';
import { INTERNAL_ROUTES, extractHost, isInternalUrl } from '@shared/urls';
import { kinesisService } from '@renderer/services/kinesisService';
import {
  GlassButton,
  GlassSwitch,
  GlassToggleChip,
} from '@renderer/components/ui/GlassControls';

interface ShieldPopoverProps {
  shield: ShieldStats;
  activeTab: Tab;
  onClose: () => void;
  onOpenDashboard: (url: string) => void;
}

export const ShieldPopover: React.FC<ShieldPopoverProps> = ({
  shield,
  activeTab,
  onClose,
  onOpenDashboard,
}) => {
  const host = isInternalUrl(activeTab.url) ? '' : extractHost(activeTab.url);
  const siteAllowlisted = host ? shield.allowlist.includes(host) : false;

  return (
    <div
      className="fixed inset-0 z-50"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="k-glass-surface k-glass-surface--elevated kinesis-pop absolute top-[5.5rem] right-4 w-[clamp(18rem,22vw,22rem)] p-4">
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
