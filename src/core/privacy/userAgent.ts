/**
 * Centralized User-Agent normalization across default and workspace sessions.
 * Keeps the User-Agent consistent across partitions and strips Electron/Kinesis tokens
 * while matching the actual Chromium major version shipped with Electron.
 */
export type UserAgentMode = 'default' | 'minimal' | 'firefox-like';

function getChromeMajorVersion(): string {
  const chrome = typeof process !== 'undefined' ? process.versions?.chrome : undefined;
  const major = chrome?.split('.')[0];
  return major && /^\d+$/.test(major) ? major : '134';
}

export function getConsistentDesktopUserAgent(mode: UserAgentMode = 'default'): string {
  if (mode === 'firefox-like') {
    return 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0';
  }
  const major = getChromeMajorVersion();
  const osToken =
    process.platform === 'darwin'
      ? 'Macintosh; Intel Mac OS X 10_15_7'
      : process.platform === 'win32'
        ? 'Windows NT 10.0; Win64; x64'
        : 'X11; Linux x86_64';
  return `Mozilla/5.0 (${osToken}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

export function sanitizeHeaderBrandTokens(value: string): string {
  return value
    .replace(/,?\s*"Electron";v="[^"]*"/gi, '')
    .replace(/,?\s*"Kinesis(?: Browser)?";v="[^"]*"/gi, '')
    .replace(/^\s*,\s*/, '')
    .trim();
}
