import React, { useState } from 'react';
import {
  Fingerprint,
  FlaskConical,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { ShieldStats } from '@shared/types';
import type { ShieldTestResult } from '@shared/ipc';
import { kinesisService } from '@renderer/services/kinesisService';
import {
  GlassButton,
  GlassSwitch,
  GlassToggleChip,
} from '@renderer/components/ui/GlassControls';

interface PrivacyViewProps {
  shield: ShieldStats;
}

export const PrivacyView: React.FC<PrivacyViewProps> = ({ shield }) => {
  const [newRule, setNewRule] = useState('');
  const [testUrl, setTestUrl] = useState('https://www.google-analytics.com/analytics.js');
  const [testResult, setTestResult] = useState<ShieldTestResult | null>(null);

  const handleAddRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRule.trim()) return;
    await kinesisService.shield.addCustomRule(newRule.trim());
    setNewRule('');
  };

  const handleTest = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await kinesisService.shield.testUrl(testUrl.trim());
    setTestResult(res);
  };

  return (
    <div className="kinesis-scroll h-full w-full overflow-y-auto px-8 py-8" style={{ backgroundColor: 'var(--k-bg-base)' }}>
      <div className="mx-auto max-w-[clamp(44rem,72vw,68rem)]">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-serif-editorial flex items-center gap-2.5 text-2xl font-normal" style={{ color: 'var(--text-primary)' }}>
              <ShieldCheck className="h-5 w-5" style={{ color: shield.enabled ? 'var(--sage)' : 'var(--terracotta)' }} />
              Privacy Shield & Cookie Defense
            </h1>
            <p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
              Native request-interception filter attached per isolated workspace session.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <GlassButton
              size="sm"
              onClick={() => void kinesisService.shield.resetStats()}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Counters
            </GlassButton>
            <GlassToggleChip
              label={shield.enabled ? 'Shield Active' : 'Shield Paused'}
              checked={shield.enabled}
              onChange={(next) => void kinesisService.shield.updateConfig({ enabled: next })}
            />
          </div>
        </div>

        {/* Metrics */}
        <div className="mb-8 grid grid-cols-2 gap-3.5 sm:grid-cols-5">
          <Metric label="Total Blocked" value={shield.totalBlocked} color="var(--text-primary)" />
          <Metric label="Ads" value={shield.byCategory.ad} color="var(--k-success-ink)" />
          <Metric label="Trackers" value={shield.byCategory.tracker} color="var(--k-warning-ink)" />
          <Metric label="Telemetry" value={shield.byCategory.telemetry} color="var(--text-secondary)" />
          <Metric label="Fingerprints" value={shield.byCategory.fingerprint} color="var(--k-success-ink)" />
        </div>

        {/* Toggles + Tester */}
        <div className="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="kinesis-card rounded-[var(--radius-panel)] p-4">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--k-text-muted)' }}>
              Protection Layers
            </h2>
            <div className="space-y-2">
              <GlassSwitch
                label="Ad & Malvertising Filter"
                description="Cancels known ad network scripts and bid endpoints."
                checked={shield.blockAds}
                onChange={(v) => void kinesisService.shield.updateConfig({ blockAds: v })}
              />
              <GlassSwitch
                label="Cross-Site Trackers & UTM Stripper"
                description="Blocks analytics pixels and strips fbclid/gclid/utm_* params."
                checked={shield.blockTrackers}
                onChange={(v) => void kinesisService.shield.updateConfig({ blockTrackers: v })}
              />
              <GlassSwitch
                label="Telemetry Endpoint Blocking"
                description="Stops RUM, crash-ingest, and session-replay beacons."
                checked={shield.blockTelemetry}
                onChange={(v) => void kinesisService.shield.updateConfig({ blockTelemetry: v })}
              />
              <GlassSwitch
                label="Anti-Fingerprinting Shield"
                description="Deterministic Canvas 2D noise, WebGL masking, AudioContext jitter, DNT & GPC."
                checked={shield.fingerprintProtection}
                onChange={(v) => void kinesisService.shield.updateConfig({ fingerprintProtection: v })}
                icon={<Fingerprint className="h-3.5 w-3.5" style={{ color: 'var(--sage)' }} />}
              />
              <GlassSwitch
                label="Upgrade HTTP → HTTPS"
                description="Automatically upgrades non-local insecure page navigations."
                checked={shield.httpsUpgrade}
                onChange={(v) => void kinesisService.shield.updateConfig({ httpsUpgrade: v })}
              />
              <GlassSwitch
                label="Block Third-Party Cookies"
                description="Strips Cookie & Set-Cookie headers on cross-origin subrequests."
                checked={shield.thirdPartyCookieBlocking}
                onChange={(v) => void kinesisService.shield.updateConfig({ thirdPartyCookieBlocking: v })}
              />
            </div>
          </div>

          <div className="space-y-4">
            <form onSubmit={handleTest} className="kinesis-card rounded-[var(--radius-panel)] p-4">
              <h2 className="mb-2 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--k-text-muted)' }}>
                <FlaskConical className="h-3.5 w-3.5" />
                Live Filter Rule Tester
              </h2>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={testUrl}
                  onChange={(e) => setTestUrl(e.target.value)}
                  className="flex-1 rounded-full border px-3.5 py-1.5 font-mono text-xs outline-none focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)]"
                  style={{ backgroundColor: 'var(--k-bg-input)', borderColor: 'var(--k-border)', color: 'var(--k-text-primary)' }}
                />
                <GlassButton type="submit" variant="primary" size="sm">
                  Test
                </GlassButton>
              </div>
              {testResult && (
                <div
                  className="mt-2.5 rounded-[var(--radius-control)] border px-3 py-2 font-mono text-[0.6875rem]"
                  style={{
                    borderColor: testResult.blocked ? 'var(--k-success)' : 'var(--k-border)',
                    color: testResult.blocked ? 'var(--k-success)' : 'var(--k-text-secondary)',
                    backgroundColor: 'var(--k-bg-elevated)',
                  }}
                >
                  {testResult.blocked
                    ? `BLOCKED · category=${testResult.category} · rule=${testResult.rule}`
                    : 'ALLOWED · no matching filter rule'}
                </div>
              )}
            </form>

            <div className="kinesis-card rounded-[var(--radius-panel)] p-4">
              <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--k-text-muted)' }}>
                Custom EasyList Rules
              </h2>
              <form onSubmit={handleAddRule} className="mb-3 flex gap-2">
                <input
                  type="text"
                  value={newRule}
                  onChange={(e) => setNewRule(e.target.value)}
                  placeholder="||ads.example.com^ or @@||trusted.com^"
                  className="flex-1 rounded-full border px-3.5 py-1.5 font-mono text-xs outline-none focus-visible:border-[var(--ws-accent)] focus-visible:shadow-[0_0_0_0.125rem_var(--ws-accent-soft)]"
                  style={{ backgroundColor: 'var(--k-bg-input)', borderColor: 'var(--k-border)', color: 'var(--k-text-primary)' }}
                />
                <GlassButton type="submit" size="sm">
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </GlassButton>
              </form>
              <div className="space-y-1.5">
                {shield.customBlockRules.length === 0 ? (
                  <div className="text-[0.6875rem]" style={{ color: 'var(--k-text-muted)' }}>
                    No custom rules yet. Prefix with <code>@@</code> for allow rules.
                  </div>
                ) : (
                  shield.customBlockRules.map((rule) => (
                    <div
                      key={rule}
                      className="flex items-center justify-between rounded-[var(--radius-control)] border px-3 py-1.5 font-mono text-xs"
                      style={{ borderColor: 'var(--k-border)', backgroundColor: 'var(--k-bg-elevated)' }}
                    >
                      <span style={{ color: 'var(--k-text-primary)' }}>{rule}</span>
                      <GlassButton
                        variant="danger"
                        size="sm"
                        onClick={() => void kinesisService.shield.removeCustomRule(rule)}
                        className="!h-6 !w-6 !rounded-full !p-0"
                        title="Remove custom rule"
                      >
                        <Trash2 className="h-3 w-3" />
                      </GlassButton>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Allowlist & recent blocked */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="kinesis-card rounded-[var(--radius-panel)] p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--k-text-muted)' }}>
              Top Blocked Hosts
            </h2>
            {shield.topBlockedHosts.length === 0 ? (
              <div className="py-4 text-xs" style={{ color: 'var(--k-text-muted)' }}>
                Browse sites to see live blocked host metrics.
              </div>
            ) : (
              <div className="space-y-1.5">
                {shield.topBlockedHosts.map((h) => (
                  <div key={h.host} className="flex items-center justify-between text-xs">
                    <span className="font-mono" style={{ color: 'var(--k-text-primary)' }}>{h.host}</span>
                    <span className="font-mono text-[11px]" style={{ color: 'var(--k-text-muted)' }}>
                      {h.count} · {h.category}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="kinesis-card rounded-[var(--radius-panel)] p-4">
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--k-text-muted)' }}>
              Site Allowlist ({shield.allowlist.length})
            </h2>
            {shield.allowlist.length === 0 ? (
              <div className="py-4 text-xs" style={{ color: 'var(--k-text-muted)' }}>
                All sites protected. Toggle per-site allowlist from the toolbar Shield popover.
              </div>
            ) : (
              <div className="space-y-1.5">
                {shield.allowlist.map((domain) => (
                  <div
                    key={domain}
                    className="flex items-center justify-between rounded-[var(--radius-control)] border px-3 py-1.5 text-xs"
                    style={{ borderColor: 'var(--k-border)' }}
                  >
                    <span className="font-mono" style={{ color: 'var(--k-text-primary)' }}>{domain}</span>
                    <GlassButton
                      variant="danger"
                      size="sm"
                      onClick={() => void kinesisService.shield.toggleDomainAllowlist(domain)}
                    >
                      Remove
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

function Metric({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="kinesis-card rounded-[var(--radius-card)] p-3.5">
      <div className="text-[0.65625rem]" style={{ color: 'var(--k-text-muted)' }}>{label}</div>
      <div className="mt-1 font-mono text-2xl font-semibold tabular-nums" style={{ color }}>
        {value.toLocaleString()}
      </div>
    </div>
  );
}
