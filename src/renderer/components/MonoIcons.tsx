import React from 'react';
import { FileCode2, Globe, Terminal } from 'lucide-react';
import { extractHost } from '@shared/urls';
import kinesisLogoUrl from '../assets/kinesis-logo.png';

/**
 * Official Kinesis browser logo mark.
 */
export const KinesisMark: React.FC<{ className?: string; style?: React.CSSProperties }> = ({
  className = 'h-3.5 w-3.5',
  style,
}) => (
  <img
    src={kinesisLogoUrl}
    alt="Kinesis"
    draggable={false}
    className={className}
    style={{ objectFit: 'contain', borderRadius: '22%', ...style }}
  />
);

/**
 * Bespoke high-DPI custom bookmark star vector icon (strictly for omnibox bookmark toggle, never tabs).
 */
export const BookmarkStarIcon: React.FC<{
  filled?: boolean;
  className?: string;
  style?: React.CSSProperties;
}> = ({ filled = false, className = 'h-4 w-4', style }) => (
  <svg
    viewBox="0 0 24 24"
    fill={filled ? 'currentColor' : 'none'}
    stroke="currentColor"
    strokeWidth="1.95"
    strokeLinecap="square"
    strokeLinejoin="miter"
    className={className}
    style={style}
    aria-hidden="true"
  >
    <path d="M12 2.6l2.82 5.72 6.3.92-4.56 4.44 1.08 6.28L12 17l-5.64 2.96 1.08-6.28L2.88 9.24l6.3-.92L12 2.6z" />
  </svg>
);

export type NavBrandKind =
  | 'docs'
  | 'autofill'
  | 'memory'
  | 'saved'
  | 'history'
  | 'downloads'
  | 'shield'
  | 'hub';

/**
 * Official full-color multi-tone navigation brand SVGs (zero background scrims, sharp 1.85–2px strokes).
 */
export const NavBrandIcon: React.FC<{
  kind: NavBrandKind;
  className?: string;
}> = ({ kind, className = 'h-3.5 w-3.5' }) => {
  switch (kind) {
    // Official Google Docs-inspired blue folded document mark (zero outer scrim)
    case 'docs':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path d="M6 2.5h8.2L19.5 7.8v12.7a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-17a1 1 0 0 1 1-1z" fill="#4285F4" />
          <path d="M14.2 2.5v5.3h5.3l-5.3-5.3z" fill="#1967D2" />
          <path d="M8.2 12h7.6M8.2 15.2h7.6M8.2 18.2h4.6" stroke="#FFFFFF" strokeWidth="1.9" strokeLinecap="square" />
        </svg>
      );

    // Full-color emerald identity/check mark (zero outer scrim)
    case 'autofill':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <circle cx="9.2" cy="7.5" r="3.4" fill="#10B981" />
          <path d="M3 19.2c0-3.2 2.8-5.5 6.2-5.5 1.9 0 3.6.7 4.7 1.8" stroke="#10B981" strokeWidth="2" strokeLinecap="square" />
          <path d="m14.2 16.4 2.4 2.4 4.6-5.2" stroke="#059669" strokeWidth="2.2" strokeLinecap="square" strokeLinejoin="miter" />
          <path d="m14.2 16.4 2.4 2.4 4.6-5.2" stroke="#34D399" strokeWidth="1.85" strokeLinecap="square" strokeLinejoin="miter" />
        </svg>
      );

    // Full-color neural node graph emblem (teal / amber / sky — zero purple/violet, zero scrim)
    case 'memory':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path d="M6.5 7.5 12 12m0 0 6-4.5M12 12l-1 6.5M12 12l6.2 5" stroke="#14B8A6" strokeWidth="1.9" strokeLinecap="square" />
          <circle cx="6.2" cy="7" r="2.5" fill="#38BDF8" />
          <circle cx="18.2" cy="7.2" r="2.5" fill="#E5A14B" />
          <circle cx="12" cy="12" r="2.7" fill="#14B8A6" />
          <circle cx="10.8" cy="18.6" r="2.1" fill="#4DAE7E" />
          <circle cx="18.4" cy="17.2" r="2" fill="#E8834A" />
        </svg>
      );

    // Full-color golden-amber bookmark ribbon (zero scrim, never a star inside tabs)
    case 'saved':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path d="M6.2 3h11.6v18.2L12 16.8l-5.8 4.4V3z" fill="#E5A14B" />
          <path d="M12 3h5.8v18.2L12 16.8V3z" fill="#D97706" />
        </svg>
      );

    // Full-color sky-blue rewind clock emblem (zero scrim)
    case 'history':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path d="M4.2 12a7.8 7.8 0 1 1 2.1 5.4" stroke="#38BDF8" strokeWidth="2" strokeLinecap="square" />
          <path d="M4.2 6.8v4.6h4.6" stroke="#0EA5E9" strokeWidth="2" strokeLinecap="square" strokeLinejoin="miter" />
          <path d="M12 7.5V12l3.4 2" stroke="#E5A14B" strokeWidth="2" strokeLinecap="square" strokeLinejoin="miter" />
        </svg>
      );

    // Full-color teal/sky download tray emblem (zero scrim)
    case 'downloads':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path d="M12 3.5v10.8m0 0-4.2-4.2M12 14.3l4.2-4.2" stroke="#14B8A6" strokeWidth="2.1" strokeLinecap="square" strokeLinejoin="miter" />
          <path d="M4 16.8v2.7h16v-2.7" stroke="#38BDF8" strokeWidth="2" strokeLinecap="square" strokeLinejoin="miter" />
        </svg>
      );

    // Full-color two-tone emerald security shield (zero scrim)
    case 'shield':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path d="M12 2.4 4.2 5.6v5.8c0 5 3.3 9.1 7.8 10.4 4.5-1.3 7.8-5.4 7.8-10.4V5.6L12 2.4z" fill="#10B981" />
          <path d="M12 2.4v19.4c4.5-1.3 7.8-5.4 7.8-10.4V5.6L12 2.4z" fill="#059669" />
          <path d="m8.6 12.1 2.3 2.3 4.7-5" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="square" strokeLinejoin="miter" />
        </svg>
      );

    // Full-color modular amber/teal plugin block emblem (zero scrim)
    case 'hub':
      return (
        <svg viewBox="0 0 24 24" className={className} fill="none" aria-hidden="true">
          <path d="M4 9.5h6.5v10.5H4V9.5z" fill="#E5A14B" />
          <path d="M13.5 4H20v6.5h-6.5V4z" fill="#14B8A6" />
          <path d="M13.5 13.5H20V20h-6.5v-6.5z" fill="#38BDF8" />
          <path d="M4 4h6.5v3.2H4V4z" fill="#E8834A" />
        </svg>
      );
  }
};

/**
 * Official full-color brand SVG logos mapped cleanly from hostname (zero scrim boxes/bubbles/pills).
 * Monochrome-by-brand logos (GitHub, Wikipedia) inherit `currentColor` for crisp contrast on dark & light themes.
 */
export const SiteLineIcon: React.FC<{
  url: string;
  className?: string;
  size?: number;
  style?: React.CSSProperties;
}> = ({ url, className = 'h-4 w-4', size, style }) => {
  const host = extractHost(url);
  const svgStyle: React.CSSProperties = { shapeRendering: 'geometricPrecision', ...style };
  const dims = size ? { width: size, height: size } : {};

  // YouTube — official red play mark + crisp white triangle
  if (host.includes('youtube') || host.includes('youtu.be')) {
    return (
      <svg viewBox="0 0 24 24" {...dims} className={className} style={svgStyle} shapeRendering="geometricPrecision" aria-hidden="true">
        <path
          d="M22.5 7.2a2.8 2.8 0 0 0-2-2C18.7 4.7 12 4.7 12 4.7s-6.7 0-8.5.5a2.8 2.8 0 0 0-2 2C1 9 1 12 1 12s0 3 .5 4.8a2.8 2.8 0 0 0 2 2c1.8.5 8.5.5 8.5.5s6.7 0 8.5-.5a2.8 2.8 0 0 0 2-2C23 15 23 12 23 12s0-3-.5-4.8z"
          fill="#FF0000"
        />
        <path d="M9.75 15.1V8.9L15.4 12l-5.65 3.1z" fill="#FFFFFF" />
      </svg>
    );
  }

  // Gmail — official 4-color M envelope
  if (host.includes('mail.google') || host.includes('gmail')) {
    return (
      <svg viewBox="0 0 24 24" {...dims} className={className} style={svgStyle} shapeRendering="geometricPrecision" fill="none" aria-hidden="true">
        <path d="M2 7.5V18a1.5 1.5 0 0 0 1.5 1.5H6V11L2 7.5z" fill="#4285F4" />
        <path d="M22 7.5V18a1.5 1.5 0 0 1-1.5 1.5H18V11l4-3.5z" fill="#34A853" />
        <path d="M18 11V5.6l-6 4.5-6-4.5V11l6 4.5 6-4.5z" fill="#EA4335" />
        <path d="M18 5.6V11l4-3.5V6.3a1.8 1.8 0 0 0-2.88-1.44L18 5.6z" fill="#FBBC05" />
        <path d="M6 5.6V11L2 7.5V6.3a1.8 1.8 0 0 1 2.88-1.44L6 5.6z" fill="#C5221F" />
      </svg>
    );
  }

  // GitHub — official Octocat silhouette (adaptive crisp currentColor)
  if (host.includes('github')) {
    return (
      <svg viewBox="0 0 24 24" {...dims} className={className} style={svgStyle} shapeRendering="geometricPrecision" fill="currentColor" aria-hidden="true">
        <path d="M12 2C6.48 2 2 6.58 2 12.23c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49 0-.24-.01-.88-.01-1.72-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.49-1.11-1.49-.91-.64.07-.63.07-.63 1 .07 1.53 1.05 1.53 1.05.9 1.56 2.35 1.11 2.92.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.14-4.56-5.07 0-1.12.39-2.03 1.03-2.75-.1-.26-.45-1.3.1-2.71 0 0 .84-.27 2.75 1.05a9.3 9.3 0 0 1 5 0c1.91-1.32 2.75-1.05 2.75-1.05.55 1.41.2 2.45.1 2.71.64.72 1.03 1.63 1.03 2.75 0 3.94-2.34 4.81-4.57 5.06.36.32.68.94.68 1.9 0 1.37-.01 2.48-.01 2.81 0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.23C22 6.58 17.52 2 12 2z" />
      </svg>
    );
  }

  // Hacker News — official YC orange (#FF6600) crisp Y mark (zero container fill/scrim)
  if (host.includes('ycombinator') || host.includes('news.ycombinator')) {
    return (
      <svg viewBox="0 0 24 24" {...dims} className={className} style={svgStyle} shapeRendering="geometricPrecision" fill="none" aria-hidden="true">
        <path d="M5.2 3.8 12 13.8l6.8-10" stroke="#FF6600" strokeWidth="2.9" strokeLinecap="square" strokeLinejoin="miter" />
        <path d="M12 13.8v6.8" stroke="#FF6600" strokeWidth="2.9" strokeLinecap="square" />
      </svg>
    );
  }

  // Electron Docs — official cyan atom emblem (#2BC4E0 / #9FEAF9)
  if (host.includes('electronjs') || host.includes('electron')) {
    return (
      <svg viewBox="0 0 24 24" {...dims} className={className} style={svgStyle} shapeRendering="geometricPrecision" fill="none" aria-hidden="true">
        <ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(30 12 12)" stroke="#2BC4E0" strokeWidth="1.95" />
        <ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(-30 12 12)" stroke="#2BC4E0" strokeWidth="1.95" />
        <ellipse cx="12" cy="12" rx="9.5" ry="4" transform="rotate(90 12 12)" stroke="#47848F" strokeWidth="1.95" />
        <circle cx="12" cy="12" r="2.2" fill="#2BC4E0" />
      </svg>
    );
  }

  // MDN Web Docs — official MDN blue/cyan slash + M mark
  if (host.includes('mozilla') || host.includes('mdn')) {
    return (
      <svg viewBox="0 0 24 24" {...dims} className={className} style={svgStyle} shapeRendering="geometricPrecision" fill="none" aria-hidden="true">
        <path d="M3.8 18.5 7 5.5" stroke="#2563EB" strokeWidth="2.4" strokeLinecap="square" />
        <path d="M9.1 18.5 12.3 5.5" stroke="#60A5FA" strokeWidth="2.4" strokeLinecap="square" />
        <path d="M14.2 18.5V6l3.3 7 3.3-7v12.5" stroke="#3B82F6" strokeWidth="2.1" strokeLinecap="square" strokeLinejoin="miter" />
      </svg>
    );
  }

  // Wikipedia — official double-crossed serif W (adaptive crisp currentColor)
  if (host.includes('wikipedia') || host.includes('wiki')) {
    return (
      <svg viewBox="0 0 24 24" {...dims} className={className} style={svgStyle} shapeRendering="geometricPrecision" fill="none" aria-hidden="true">
        <path
          d="M2.2 6h3.2M9.6 6h4.8M18.6 6h3.2M3.8 6l4.2 12.2L12.6 7.4M9.8 7.4l4.6 10.8L20.2 6"
          stroke="currentColor"
          strokeWidth="1.95"
          strokeLinecap="square"
          strokeLinejoin="miter"
        />
      </svg>
    );
  }

  // Cover Your Tracks / EFF / Privacy — crisp two-tone emerald shield (zero outer scrim)
  if (host.includes('eff.org') || host.includes('coveryourtracks') || host.includes('privacy')) {
    return (
      <svg viewBox="0 0 24 24" {...dims} className={className} style={svgStyle} shapeRendering="geometricPrecision" fill="none" aria-hidden="true">
        <path d="M12 2.4 4.2 5.6v5.8c0 5 3.3 9.1 7.8 10.4 4.5-1.3 7.8-5.4 7.8-10.4V5.6L12 2.4z" fill="#10B981" />
        <path d="M12 2.4v19.4c4.5-1.3 7.8-5.4 7.8-10.4V5.6L12 2.4z" fill="#059669" />
        <path d="m8.6 12.1 2.3 2.3 4.7-5" stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="square" strokeLinejoin="miter" />
      </svg>
    );
  }

  if (host.includes('news')) {
    return (
      <svg viewBox="0 0 24 24" {...dims} className={className} style={svgStyle} shapeRendering="geometricPrecision" fill="none" aria-hidden="true">
        <path d="M4.5 4h15v16h-15z" fill="#EA4335" />
        <path d="M8 8.5h8M8 12h8M8 15.5h5" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="square" />
      </svg>
    );
  }

  if (host.includes('dev') || host.includes('docs')) {
    return <FileCode2 {...dims} className={className} style={{ color: '#3B82F6', ...svgStyle }} strokeWidth={2} />;
  }
  if (host.includes('terminal') || host.includes('cli')) {
    return <Terminal {...dims} className={className} style={{ color: '#4DAE7E', ...svgStyle }} strokeWidth={2} />;
  }
  return <Globe {...dims} className={className} style={{ color: '#38BDF8', ...svgStyle }} strokeWidth={1.95} />;
};

/**
 * Official full-color vector search provider logos (zero scrim boxes, high-DPI).
 */
export const ProviderLineIcon: React.FC<{
  id: string;
  className?: string;
  style?: React.CSSProperties;
}> = ({ id, className = 'h-4 w-4', style }) => {
  if (id === 'google') {
    return (
      <svg viewBox="0 0 24 24" className={className} style={style} fill="none" aria-hidden="true">
        <path
          d="M21 12.2c0-.6-.05-1.15-.15-1.7H12v3.3h5.1c-.23 1.18-.9 2.18-1.92 2.85v2.36h3.1C20.06 17.34 21 14.98 21 12.2z"
          fill="#4285F4"
        />
        <path
          d="M12 21c2.52 0 4.64-.84 6.18-2.26l-3.1-2.36c-.84.56-1.9.9-3.08.9-2.37 0-4.38-1.6-5.1-3.75H3.7v2.44A9 9 0 0 0 12 21z"
          fill="#34A853"
        />
        <path
          d="M6.9 13.53A5.4 5.4 0 0 1 6.62 12c0-.53.1-1.05.28-1.53V8.03H3.7A9 9 0 0 0 3 12c0 1.45.35 2.82.7 3.97l3.2-2.44z"
          fill="#FBBC05"
        />
        <path
          d="M12 6.72c1.37 0 2.6.47 3.57 1.4l2.68-2.68C16.63 3.93 14.52 3 12 3a9 9 0 0 0-8.3 5.03l3.2 2.44c.72-2.15 2.73-3.75 5.1-3.75z"
          fill="#EA4335"
        />
      </svg>
    );
  }
  if (id === 'bing') {
    return (
      <svg viewBox="0 0 24 24" className={className} style={style} fill="none" aria-hidden="true">
        <path d="M6.5 3 10.6 4.5v12.1l4.6-2.7-2.4-1.1-1.5-3.6 7.1 2.6v4l-7.8 4.6-4.1-2.3V3z" fill="#00A4EF" />
        <path d="m10.6 16.6 4.6-2.7 3.2 1.9-7.8 4.6v-3.8z" fill="#0078D4" />
        <path d="m11.3 9.2 1.5 3.6 2.4 1.1 3.2-2.1-7.1-2.6z" fill="#2563EB" />
      </svg>
    );
  }
  if (id === 'duckduckgo') {
    return (
      <svg viewBox="0 0 24 24" className={className} style={style} fill="none" aria-hidden="true">
        <path d="M12 2.2a9.8 9.8 0 1 0 0 19.6 9.8 9.8 0 0 0 0-19.6z" fill="#DE5833" />
        <path
          d="M9.6 18.2c.2-3-.7-5-1-6.9-.3-2 1-3.8 3.2-3.8 2.1 0 3.3 1.5 3.3 3.3 0 .4 2.9.2 2.9 1.5 0 .9-1.8 1.5-2.9 1.5l.4 4.4"
          fill="#FFFFFF"
        />
        <path d="M14.7 10.8c1.5-.1 3.3 0 3.3 1.2 0 .9-1.8 1.5-3.3 1.5" fill="#F5B400" />
        <circle cx="11.4" cy="9.5" r="0.9" fill="#1C1D1C" />
        <path d="M10.2 15.8h3.6" stroke="#4DAE7E" strokeWidth="2" strokeLinecap="square" />
      </svg>
    );
  }
  if (id === 'brave') {
    return (
      <svg viewBox="0 0 24 24" className={className} style={style} fill="none" aria-hidden="true">
        <path d="M12 2.4 19.4 5.8l1.3 5.2-3 7.2L12 21.6l-5.7-3.4-3-7.2 1.3-5.2L12 2.4z" fill="#FB542B" />
        <path d="M12 2.4v19.2l5.7-3.4 3-7.2-1.3-5.2L12 2.4z" fill="#E32C24" />
        <path d="M8.1 9.2 12 11.4l3.9-2.2-.8 3.6L12 14.5l-3.1-1.7-.8-3.6z" fill="#FFFFFF" />
        <path d="M9.6 15.2 12 17.6l2.4-2.4-1.2-.8L12 15.4l-1.2-1-1.2.8z" fill="#FFFFFF" />
      </svg>
    );
  }
  if (id === 'ecosia') {
    return (
      <svg viewBox="0 0 24 24" className={className} style={style} fill="none" aria-hidden="true">
        <path d="M4.8 19.2C4.8 11.4 10 4.8 19.2 4.8c0 9.2-6.6 14.4-14.4 14.4z" fill="#3B9B3F" />
        <path d="M4.8 19.2c4.2-4.6 7.8-7.2 11.4-9.8" stroke="#F7D154" strokeWidth="2" strokeLinecap="square" />
      </svg>
    );
  }
  if (id === 'startpage') {
    return (
      <svg viewBox="0 0 24 24" className={className} style={style} fill="none" aria-hidden="true">
        <circle cx="10.8" cy="10.8" r="6.4" stroke="#2563EB" strokeWidth="2.4" />
        <path d="m15.6 15.6 4.8 4.8" stroke="#10B981" strokeWidth="2.6" strokeLinecap="square" />
        <circle cx="10.8" cy="10.8" r="2.2" fill="#E5A14B" />
      </svg>
    );
  }
  return <Globe className={className} style={{ color: '#38BDF8', ...style }} strokeWidth={2} />;
};

/**
 * Official full-color WhatsApp SVG glyph (#25D366) for the persistent sidebar integration.
 */
export const WhatsAppIcon: React.FC<{ className?: string; style?: React.CSSProperties }> = ({
  className = 'h-4 w-4',
  style,
}) => (
  <svg
    viewBox="0 0 24 24"
    fill="#25D366"
    className={className}
    style={style}
    aria-hidden="true"
  >
    <path d="M20.52 3.48A11.86 11.86 0 0 0 12.06 0C5.47 0 .11 5.36.11 11.95c0 2.1.55 4.16 1.6 5.98L0 24l6.25-1.64a11.93 11.93 0 0 0 5.81 1.48h.01c6.59 0 11.95-5.36 11.95-11.95 0-3.19-1.24-6.19-3.5-8.41ZM12.07 21.8h-.01a9.9 9.9 0 0 1-5.05-1.38l-.36-.22-3.71.97.99-3.62-.24-.37a9.89 9.89 0 0 1-1.52-5.23c0-5.46 4.44-9.9 9.9-9.9 2.64 0 5.13 1.03 7 2.9a9.84 9.84 0 0 1 2.9 7c0 5.46-4.44 9.85-9.9 9.85Zm5.43-7.41c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.07-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.22 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z" />
  </svg>
);
