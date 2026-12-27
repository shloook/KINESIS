import type { KinesisPlugin } from '@shared/plugin-sdk';

const READER_FOCUS_CSS = `
  html, body {
    background: #0F172A !important;
    color: #E2E8F0 !important;
  }
  body {
    max-width: 740px !important;
    margin: 0 auto !important;
    padding: 40px 28px 80px !important;
    font-family: Georgia, "Iowan Old Style", "Times New Roman", serif !important;
    font-size: 18px !important;
    line-height: 1.75 !important;
    letter-spacing: 0.01em !important;
  }
  h1, h2, h3, h4 {
    color: #F8FAFC !important;
    font-family: Inter, system-ui, -apple-system, sans-serif !important;
    line-height: 1.25 !important;
    margin-top: 1.6em !important;
  }
  a {
    color: #818CF8 !important;
    text-decoration-color: rgba(129, 140, 248, 0.45) !important;
  }
  pre, code {
    background: #1E293B !important;
    color: #2DD4BF !important;
    border-radius: 6px !important;
  }
  nav, aside, footer, header[role="banner"], .sidebar, .ad, .ads, .advertisement {
    opacity: 0.18 !important;
    transition: opacity 0.2s ease !important;
  }
  nav:hover, aside:hover, footer:hover {
    opacity: 1 !important;
  }
  img, video, figure {
    max-width: 100% !important;
    border-radius: 10px !important;
  }
`;

/**
 * Reference Plugin 2: Reader Focus
 * Injects clean, distraction-free Slate/Indigo/Teal typography into the active WebContentsView.
 */
export const readerFocusPlugin: KinesisPlugin = {
  id: 'sdk-reader-focus',
  name: 'Reader Focus',
  version: '1.0.0',
  description: 'Injects calm, high-contrast typography and dims sidebars on the active page.',
  permissions: ['css', 'commands', 'tabs'],
  toolbarButtons: [
    {
      id: 'reader-focus-btn',
      label: 'Reader Focus Mode',
      icon: 'book',
      commandId: 'apply-reader-focus',
    },
  ],
  commands: [
    {
      id: 'apply-reader-focus',
      title: 'Reader Focus: Apply Clean Typography',
      subtitle: 'Format active web page into a focused 740px reading column',
      run: (ctx) => {
        const active = ctx.getActiveTab();
        if (!active || !/^https?:\/\//i.test(active.url)) {
          ctx.notify('Open an http(s) page first to activate Reader Focus.', 'warning');
          return;
        }
        ctx.insertCssIntoActive(READER_FOCUS_CSS);
      },
    },
    {
      id: 'reset-reader-focus',
      title: 'Reader Focus: Restore Original Page Style',
      subtitle: 'Reload active page to clear injected reading styles',
      run: (ctx) => {
        const active = ctx.getActiveTab();
        if (active && /^https?:\/\//i.test(active.url)) {
          ctx.openTab(active.url);
          ctx.notify('Opened clean copy of active page.', 'info');
        }
      },
    },
  ],
  onActivate() {
    // Declarative command/CSS plugin; nothing heavy initialized at startup.
  },
  onDeactivate() {
    // Clean teardown.
  },
};
