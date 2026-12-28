import type { DownloadItem } from './types';

export type DownloadStatusFilter = 'all' | DownloadItem['state'];

const VALID_STATES = new Set<DownloadItem['state']>([
  'progressing',
  'completed',
  'cancelled',
  'interrupted',
]);

export const MAX_DOWNLOAD_HISTORY = 200;

export function getDownloadStatusMeta(state: DownloadItem['state']): {
  label: string;
  tone: 'success' | 'accent' | 'danger' | 'muted';
} {
  switch (state) {
    case 'completed':
      return { label: 'Completed', tone: 'success' };
    case 'progressing':
      return { label: 'In Progress', tone: 'accent' };
    case 'interrupted':
      return { label: 'Failed', tone: 'danger' };
    case 'cancelled':
      return { label: 'Canceled', tone: 'muted' };
  }
}

export function formatDownloadDomain(url: string): string {
  if (!url) return 'Unknown source';
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

export function formatDownloadTimestamp(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return 'Unknown date';
  try {
    return new Date(timestamp).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Unknown date';
  }
}

export function canRetryDownload(item: DownloadItem): boolean {
  if (item.state !== 'interrupted' && item.state !== 'cancelled') return false;
  return /^https?:\/\//i.test(item.url.trim());
}

/**
 * Safely normalizes persisted download records, discarding malformed entries so
 * missing or corrupted local state never crashes the UI or storage loader.
 */
export function sanitizeDownloadHistory(raw: unknown): DownloadItem[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: DownloadItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Partial<DownloadItem>;
    if (typeof item.id !== 'string' || !item.id.trim()) continue;
    const state =
      typeof item.state === 'string' && VALID_STATES.has(item.state as DownloadItem['state'])
        ? (item.state as DownloadItem['state'])
        : 'interrupted';
    const filename =
      typeof item.filename === 'string' && item.filename.trim()
        ? item.filename.trim()
        : 'download';
    cleaned.push({
      id: item.id,
      filename,
      url: typeof item.url === 'string' ? item.url : '',
      savePath: typeof item.savePath === 'string' ? item.savePath : '',
      totalBytes:
        typeof item.totalBytes === 'number' && Number.isFinite(item.totalBytes) && item.totalBytes >= 0
          ? item.totalBytes
          : 0,
      receivedBytes:
        typeof item.receivedBytes === 'number' &&
        Number.isFinite(item.receivedBytes) &&
        item.receivedBytes >= 0
          ? item.receivedBytes
          : 0,
      state,
      startedAt:
        typeof item.startedAt === 'number' && Number.isFinite(item.startedAt) && item.startedAt > 0
          ? item.startedAt
          : Date.now(),
      workspaceId:
        typeof item.workspaceId === 'string' && item.workspaceId.trim()
          ? item.workspaceId
          : 'personal',
    });
    if (cleaned.length >= MAX_DOWNLOAD_HISTORY) break;
  }
  return cleaned;
}

export function filterDownloads(
  items: DownloadItem[],
  query: string,
  status: DownloadStatusFilter
): DownloadItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((item) => {
    if (status !== 'all' && item.state !== status) return false;
    if (!q) return true;
    const domain = formatDownloadDomain(item.url).toLowerCase();
    return (
      item.filename.toLowerCase().includes(q) ||
      item.url.toLowerCase().includes(q) ||
      domain.includes(q)
    );
  });
}
