import type { PrintJobOptions } from './ipc';

export const PRINT_COLOR_ADJUST_CSS = `
@media print {
  *, *::before, *::after {
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
    color-adjust: exact !important;
  }
}
`;

export function normalizePrintOptions(raw?: Partial<PrintJobOptions>): PrintJobOptions {
  const validSizes = new Set(['A3', 'A4', 'A5', 'Legal', 'Letter', 'Tabloid']);
  const pageSize = raw?.pageSize && validSizes.has(raw.pageSize) ? raw.pageSize : 'A4';
  const validMargins = new Set(['default', 'none', 'minimum', 'custom']);
  const marginPreset = raw?.marginPreset && validMargins.has(raw.marginPreset) ? raw.marginPreset : 'default';
  const customMarginInches = Math.max(0, Math.min(2, Number(raw?.customMarginInches ?? 0.4) || 0));
  const scalePercent = Math.round(Math.max(50, Math.min(200, Number(raw?.scalePercent ?? 100) || 100)));
  const copies = Math.round(Math.max(1, Math.min(99, Number(raw?.copies ?? 1) || 1)));
  return {
    landscape: Boolean(raw?.landscape),
    pageSize,
    marginPreset,
    customMarginInches,
    scalePercent,
    printBackground: raw?.printBackground !== false,
    displayHeaderFooter: Boolean(raw?.displayHeaderFooter),
    color: raw?.color !== false,
    pageRanges: typeof raw?.pageRanges === 'string' ? raw.pageRanges.trim() : '',
    copies,
    deviceName: typeof raw?.deviceName === 'string' ? raw.deviceName.trim() : '',
  };
}

export function buildPrintCss(opts: PrintJobOptions): string {
  const marginRule =
    opts.marginPreset === 'none'
      ? 'margin: 0;'
      : opts.marginPreset === 'minimum'
        ? 'margin: 0.2in;'
        : opts.marginPreset === 'custom'
          ? `margin: ${opts.customMarginInches}in;`
          : '';
  const colorAdjust = opts.printBackground
    ? `*, *::before, *::after { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; }`
    : `html, body, #root { background-color: #FFFFFF !important; color: #111111 !important; }`;
  const grayscale = opts.color ? '' : `html { filter: grayscale(100%) !important; }`;
  return `
@page { size: ${opts.pageSize} ${opts.landscape ? 'landscape' : 'portrait'}; ${marginRule} }
@media print {
  ${colorAdjust}
  ${grayscale}
  [data-kinesis-no-print="true"] { display: none !important; visibility: hidden !important; }
}
`;
}

export function resolvePdfMarginsInches(opts: PrintJobOptions) {
  if (opts.marginPreset === 'none') return { top: 0, bottom: 0, left: 0, right: 0 };
  if (opts.marginPreset === 'minimum') return { top: 0.2, bottom: 0.2, left: 0.2, right: 0.2 };
  if (opts.marginPreset === 'custom') {
    const m = opts.customMarginInches;
    return { top: m, bottom: m, left: m, right: m };
  }
  return { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 };
}

export function parsePageRangesForPrint(spec: string): Array<{ from: number; to: number }> | undefined {
  const clean = spec.trim();
  if (!clean) return undefined;
  const ranges: Array<{ from: number; to: number }> = [];
  for (const token of clean.split(',')) {
    const part = token.trim();
    if (!part) continue;
    const match = part.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!match) continue;
    const start = Math.max(1, parseInt(match[1], 10));
    const end = match[2] ? Math.max(start, parseInt(match[2], 10)) : start;
    ranges.push({ from: start - 1, to: end - 1 });
  }
  return ranges.length > 0 ? ranges : undefined;
}
