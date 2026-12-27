import type { KinesisPlugin } from '@shared/plugin-sdk';

export const OLED_READING_MODE_CSS = `
  html, body {
    background: #000000 !important;
    color: #FFFFFF !important;
  }
  body {
    max-width: 720px !important;
    margin: 0 auto !important;
    padding: 44px 28px 90px !important;
    font-family: Georgia, "Iowan Old Style", serif !important;
    font-size: 18px !important;
    line-height: 1.78 !important;
    color: #E5E5E5 !important;
  }
  h1, h2, h3, h4, h5 {
    color: #FFFFFF !important;
    font-family: Inter, system-ui, sans-serif !important;
    font-weight: 700 !important;
    letter-spacing: -0.02em !important;
    margin-top: 1.6em !important;
  }
  a { color: #FFFFFF !important; text-decoration: underline !important; text-decoration-color: rgba(255,255,255,0.45) !important; }
  pre, code { background: #0D0D0D !important; border: 1px solid rgba(255,255,255,0.16) !important; color: #FFFFFF !important; border-radius: 6px !important; }
  nav, aside, footer, header[role="banner"], .sidebar, .ad, .ads, .advertisement { opacity: 0.12 !important; }
  nav:hover, aside:hover, footer:hover { opacity: 1 !important; }
`;

/**
 * Generates an in-page Vimium-style monochrome OLED link-hint overlay.
 * Pressing a badge key focuses/clicks the link; pressing Escape dismisses hints.
 */
export function buildLinkHintsToggleScript(): string {
  return `(() => {
    const EXISTING = document.getElementById('__kinesis_link_hints__');
    if (EXISTING) {
      EXISTING.remove();
      if (window.__kinesis_hint_cleanup__) window.__kinesis_hint_cleanup__();
      return 0;
    }

    const keys = 'ASDFGHJKLQWERTYUIOPZXCVBNM';
    const els = Array.from(document.querySelectorAll('a[href], button:not(:disabled), [role="button"], input[type="submit"]'))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 6 && r.height > 6 && r.top >= 0 && r.bottom <= window.innerHeight && r.left >= 0 && r.right <= window.innerWidth;
      })
      .slice(0, 60);

    const container = document.createElement('div');
    container.id = '__kinesis_link_hints__';
    container.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647;';
    const map = new Map();

    els.forEach((el, i) => {
      const code = i < keys.length ? keys[i] : keys[Math.floor(i / keys.length) - 1] + keys[i % keys.length];
      map.set(code, el);
      const r = el.getBoundingClientRect();
      const badge = document.createElement('span');
      badge.textContent = code;
      badge.style.cssText = 'position:fixed;left:' + Math.max(2, r.left - 4) + 'px;top:' + Math.max(2, r.top - 4) + 'px;background:#000;color:#fff;border:1px solid rgba(255,255,255,0.85);border-radius:4px;padding:1px 4px;font:700 10px ui-monospace,monospace;letter-spacing:0.04em;box-shadow:0 4px 12px rgba(0,0,0,0.85);';
      container.appendChild(badge);
    });

    document.documentElement.appendChild(container);
    let buffer = '';
    const onKey = (ev) => {
      if (ev.key === 'Escape') {
        cleanup();
        return;
      }
      if (!/^[a-z]$/i.test(ev.key)) return;
      ev.preventDefault();
      ev.stopPropagation();
      buffer += ev.key.toUpperCase();
      const exact = map.get(buffer);
      if (exact) {
        cleanup();
        exact.click();
        return;
      }
      const hasPrefix = Array.from(map.keys()).some((k) => k.startsWith(buffer));
      if (!hasPrefix) buffer = '';
    };
    const cleanup = () => {
      container.remove();
      window.removeEventListener('keydown', onKey, true);
      window.__kinesis_hint_cleanup__ = null;
    };
    window.__kinesis_hint_cleanup__ = cleanup;
    window.addEventListener('keydown', onKey, true);
    return els.length;
  })();`;
}

export function buildMinimapSnapshotScript(): string {
  return `(() => {
    const scrollHeight = Math.max(1, document.documentElement.scrollHeight || document.body.scrollHeight || 1);
    const viewportHeight = Math.max(1, window.innerHeight || 1);
    const scrollTop = Math.max(0, window.scrollY || document.documentElement.scrollTop || 0);
    const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
      .slice(0, 32)
      .map((h) => ({
        text: (h.textContent || '').trim().slice(0, 48),
        ratio: Math.max(0, Math.min(1, (h.getBoundingClientRect().top + scrollTop) / scrollHeight)),
        level: Number(h.tagName.slice(1)) || 2
      }))
      .filter((h) => h.text.length > 0);
    return {
      scrollHeight,
      viewportHeight,
      scrollTop,
      progress: Math.max(0, Math.min(1, scrollTop / Math.max(1, scrollHeight - viewportHeight))),
      headings
    };
  })();`;
}

/**
 * Built-In Page Navigation Module Extension (KinesisPlugin SDK).
 * Packages link hints, split-pane jump, OLED reading mode, and visual minimap.
 */
export const pageNavigationPlugin: KinesisPlugin = {
  id: 'sdk-page-navigation',
  name: 'Page Navigation Module',
  version: '1.0.0',
  description: 'Keyboard link hints, split-pane jump, OLED reading mode, and visual scroll minimap.',
  permissions: ['css', 'content-script', 'commands', 'tabs'],
  commands: [
    {
      id: 'reading-mode',
      title: 'Page Navigation: Toggle OLED Reading Mode',
      subtitle: 'Apply pure #000000 / #FFFFFF / #C0C0C0 reading typography',
      run: (ctx) => ctx.insertCssIntoActive(OLED_READING_MODE_CSS),
    },
    {
      id: 'open-library',
      title: 'Document Library: Open Offline Library',
      subtitle: 'View PDF & Excel workbooks with zero internet access',
      run: (ctx) => ctx.openTab('kinesis://docs'),
    },
    {
      id: 'split-pane-docs',
      title: 'Page Navigation: Split-Pane Jump to Docs',
      subtitle: 'Open Document Library alongside current workspace',
      run: (ctx) => ctx.openTab('kinesis://docs'),
    },
  ],
  onActivate() {},
  onDeactivate() {},
};
