import { useEffect, useMemo, useState } from 'react';
import type { Bookmark } from '@shared/types';
import { extractHost } from '@shared/urls';

export interface QuickAccessShortcut {
  id: string;
  title: string;
  url: string;
  isLiveModule: boolean;
}

const LIVE_ONLINE_MODULES: QuickAccessShortcut[] = [
  { id: 'live-youtube', title: 'YouTube', url: 'https://www.youtube.com', isLiveModule: true },
  { id: 'live-gmail', title: 'Gmail', url: 'https://mail.google.com', isLiveModule: true },
  { id: 'live-news', title: 'News', url: 'https://news.ycombinator.com', isLiveModule: true },
  { id: 'live-github', title: 'GitHub', url: 'https://github.com', isLiveModule: true },
  { id: 'live-mdn', title: 'MDN Docs', url: 'https://developer.mozilla.org', isLiveModule: true },
  { id: 'live-wiki', title: 'Wikipedia', url: 'https://www.wikipedia.org', isLiveModule: true },
];

/**
 * Dynamically detects connectivity and surfaces live Quick Access shortcuts
 * (YouTube, Gmail, News, GitHub, etc.) when online, merged seamlessly with
 * local bookmarks without outbound telemetry or CSP violations.
 */
export function useQuickAccess(bookmarks: Bookmark[], limit = 6) {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const shortcuts = useMemo<QuickAccessShortcut[]>(() => {
    const items: QuickAccessShortcut[] = [];
    const seenHosts = new Set<string>();

    const pushUnique = (item: QuickAccessShortcut) => {
      const host = extractHost(item.url) || item.url.toLowerCase();
      if (seenHosts.has(host)) return;
      seenHosts.add(host);
      items.push(item);
    };

    if (online) {
      for (const live of LIVE_ONLINE_MODULES) {
        if (items.length >= limit) break;
        pushUnique(live);
      }
    }

    for (const bm of bookmarks) {
      if (items.length >= limit) break;
      pushUnique({
        id: bm.id,
        title: bm.title,
        url: bm.url,
        isLiveModule: false,
      });
    }

    return items.slice(0, limit);
  }, [bookmarks, limit, online]);

  return { online, shortcuts };
}
