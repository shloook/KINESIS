import type { TransitionType } from '@shared/ipc-contracts';

export interface CapturedPageEvent {
  url: string;
  title: string;
  snippet?: string;
  favicon?: string;
  transitionType: TransitionType;
  tabId: string;
  workspaceId: string;
  timestamp: number;
  incognito?: boolean;
  hasPasswordFieldFocused?: boolean;
}

/**
 * Self-contained DOM script injected safely into the web page via WebContents.executeJavaScript
 * solely to extract the first readable snippet (never scripts, ads, forms, passwords, or cookies).
 */
export function buildSafeSnippetExtractorScript(maxChars: number = 800): string {
  const limit = Math.max(120, Math.min(1000, Math.round(maxChars)));
  return `(() => {
    try {
      const active = document.activeElement;
      const hasPasswordFocused = Boolean(active && active.tagName === 'INPUT' && active.type === 'password');
      const root = document.querySelector('main, article, [role="main"]') || document.body;
      if (!root) return { snippet: '', hasPasswordFocused };
      const clone = root.cloneNode(true);
      const dropSelectors = 'script,style,noscript,iframe,svg,canvas,input,textarea,select,button,form,nav,footer,header,aside,[hidden],[aria-hidden="true"],[role="dialog"],.ad,.ads,.advertisement,.cookie-banner';
      clone.querySelectorAll(dropSelectors).forEach((el) => el.remove());
      const raw = (clone.innerText || clone.textContent || '').replace(/\\s+/g, ' ').trim();
      return { snippet: raw.slice(0, ${limit}), hasPasswordFocused };
    } catch {
      return { snippet: '', hasPasswordFocused: false };
    }
  })();`;
}

/**
 * Non-blocking debounced ingestion scheduler that ensures rapid SPA/history events
 * never stall navigation or spike CPU usage.
 */
export class ContextInterceptor {
  private readonly pendingTimers = new Map<string, NodeJS.Timeout>();
  private readonly pendingEvents = new Map<string, CapturedPageEvent>();

  constructor(
    private readonly onCapture: (event: CapturedPageEvent) => void,
    private readonly debounceMs: number = 450
  ) {}

  enqueue(event: CapturedPageEvent): void {
    const key = event.tabId;
    const existing = this.pendingEvents.get(key);
    this.pendingEvents.set(key, {
      ...existing,
      ...event,
      snippet: event.snippet || existing?.snippet,
      favicon: event.favicon || existing?.favicon,
    });

    const prevTimer = this.pendingTimers.get(key);
    if (prevTimer) clearTimeout(prevTimer);

    const timer = setTimeout(() => {
      this.pendingTimers.delete(key);
      const payload = this.pendingEvents.get(key);
      this.pendingEvents.delete(key);
      if (payload) {
        this.onCapture(payload);
      }
    }, this.debounceMs);

    this.pendingTimers.set(key, timer);
  }

  flush(): void {
    for (const [key, timer] of this.pendingTimers.entries()) {
      clearTimeout(timer);
      this.pendingTimers.delete(key);
      const payload = this.pendingEvents.get(key);
      this.pendingEvents.delete(key);
      if (payload) this.onCapture(payload);
    }
  }

  dispose(): void {
    for (const timer of this.pendingTimers.values()) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
    this.pendingEvents.clear();
  }
}
