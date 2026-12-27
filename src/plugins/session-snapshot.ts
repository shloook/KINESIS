import type { KinesisPlugin, KinesisPluginContext, PluginTabSummary } from '@shared/plugin-sdk';

interface SessionSnapshotRecord {
  id: string;
  name: string;
  createdAt: number;
  tabs: Array<{ url: string; title: string; pinned: boolean }>;
}

const STORAGE_KEY = 'snapshots';

function readSnapshots(ctx: KinesisPluginContext): SessionSnapshotRecord[] {
  return ctx.storage.get<SessionSnapshotRecord[]>(STORAGE_KEY, []);
}

/**
 * Reference Plugin 1: Session Snapshot
 * Captures and restores tab groups cleanly via the Kinesis Plugin SDK without
 * touching raw Electron APIs or crashing the core browser.
 */
export const sessionSnapshotPlugin: KinesisPlugin = {
  id: 'sdk-session-snapshot',
  name: 'Session Snapshot',
  version: '1.0.0',
  description: 'Save and restore tab group snapshots locally using the Kinesis Plugin SDK.',
  permissions: ['tabs', 'commands', 'storage'],
  toolbarButtons: [
    {
      id: 'snapshot-btn',
      label: 'Save Session Snapshot',
      icon: 'camera',
      commandId: 'save-snapshot',
    },
  ],
  sidebarPanels: [
    {
      id: 'snapshot-panel',
      title: 'Session Snapshots',
      description: 'Quickly archive and reopen saved workspace tab sets.',
      route: 'kinesis://plugins',
    },
  ],
  commands: [
    {
      id: 'save-snapshot',
      title: 'Session Snapshot: Save Current Tabs',
      subtitle: 'Archive all open tabs in the active workspace',
      run: (ctx) => {
        const tabs: PluginTabSummary[] = ctx
          .listTabs()
          .filter((t) => /^https?:\/\//i.test(t.url) || t.url.startsWith('kinesis://'));
        if (tabs.length === 0) {
          ctx.notify('No tabs available to snapshot.', 'warning');
          return;
        }
        const existing = readSnapshots(ctx);
        const snap: SessionSnapshotRecord = {
          id: `snap-${Date.now()}`,
          name: `Snapshot ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
          createdAt: Date.now(),
          tabs: tabs.map((t) => ({ url: t.url, title: t.title, pinned: t.pinned })),
        };
        ctx.storage.set(STORAGE_KEY, [snap, ...existing].slice(0, 10));
        ctx.notify(`Saved "${snap.name}" (${snap.tabs.length} tabs).`, 'success');
      },
    },
    {
      id: 'restore-latest',
      title: 'Session Snapshot: Restore Latest Group',
      subtitle: 'Reopen the most recently saved tab snapshot',
      run: (ctx) => {
        const snaps = readSnapshots(ctx);
        const latest = snaps[0];
        if (!latest || latest.tabs.length === 0) {
          ctx.notify('No saved session snapshots yet. Run "Save Current Tabs" first.', 'info');
          return;
        }
        for (const tab of latest.tabs) {
          ctx.openTab(tab.url, { background: true, pinned: tab.pinned });
        }
        ctx.notify(`Restored "${latest.name}" (${latest.tabs.length} tabs).`, 'success');
      },
    },
    {
      id: 'clear-snapshots',
      title: 'Session Snapshot: Clear Saved Snapshots',
      subtitle: 'Remove all stored session snapshots',
      run: (ctx) => {
        ctx.storage.set(STORAGE_KEY, []);
        ctx.notify('Cleared all saved session snapshots.', 'info');
      },
    },
  ],
  onActivate(ctx) {
    const count = readSnapshots(ctx).length;
    if (count > 0) {
      ctx.notify(`Session Snapshot ready (${count} saved).`, 'info');
    }
  },
  onDeactivate() {
    // No lingering timers or handles to clean up.
  },
};
