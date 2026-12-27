import crypto from 'node:crypto';

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'gclsrc',
  'dclid',
  'msclkid',
  'yclid',
  'mc_cid',
  'mc_eid',
  '_hsenc',
  '_hsmi',
  'mkt_tok',
  'igshid',
  's_kwcid',
  'ref_src',
]);

const INTERNAL_SCHEMES = [
  'chrome://',
  'chrome-extension://',
  'devtools://',
  'edge://',
  'about:',
  'file://',
  'data:',
  'blob:',
  'javascript:',
  'kinesis://',
  'view-source:',
];

const SENSITIVE_URL_PATTERNS: RegExp[] = [
  // Auth / login / OAuth / password reset
  /\/(login|signin|sign-in|logout|auth|oauth|oauth2|sso|saml|callback|token|2fa|mfa|verify-email|reset-password|forgot-password|password)\b/i,
  // Banking, payments & finance
  /\b(bank|banking|chase|wellsfargo|bankofamerica|citibank|hsbc|barclays|paypal|stripe\.com\/payments|checkout|billing|wallet|venmo|coinbase|robinhood|fidelity|schwab|vanguard)\b/i,
  // Health & private portals
  /\b(mychart|patientportal|telehealth|healthcare\.gov)\b/i,
  // Private webmail compose/auth
  /accounts\.google\.com|login\.microsoftonline\.com|appleid\.apple\.com|id\.atlassian\.com/i,
];

export interface PrivacyFilterResult {
  allowed: boolean;
  reason?: string;
}

export function normalizeUrlForGraph(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }

    parsed.hash = '';
    parsed.hostname = parsed.hostname.toLowerCase();

    for (const key of Array.from(parsed.searchParams.keys())) {
      const lowerKey = key.toLowerCase();
      if (TRACKING_PARAMS.has(lowerKey) || lowerKey.startsWith('utm_')) {
        parsed.searchParams.delete(key);
      }
    }

    // Sort query params deterministically so canonical hashing merges identical URLs.
    parsed.searchParams.sort();

    // Strip trailing slash on pathname (except root) before serializing with query params.
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractCanonicalDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

export function hashFavicon(faviconUrl: string | undefined): string | undefined {
  if (!faviconUrl) return undefined;
  return crypto.createHash('sha256').update(faviconUrl).digest('hex').slice(0, 12);
}

export function sanitizeSnippet(rawText: string | undefined | null, maxChars: number = 800): string {
  if (!rawText) return '';
  return rawText
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    // Redact accidental email addresses or long token-like secrets in visible body text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/\b(?:sk|pk|ghp|gho|xoxb|AIza)[-_A-Za-z0-9]{16,}\b/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxChars);
}

export class ContextPrivacyFilter {
  private customExclusions: string[] = [];

  constructor(initialExclusions: string[] = []) {
    this.setCustomExclusions(initialExclusions);
  }

  setCustomExclusions(exclusions: string[]): void {
    this.customExclusions = exclusions
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean);
  }

  getCustomExclusions(): string[] {
    return this.customExclusions;
  }

  shouldCapture(
    rawUrl: string,
    context?: { incognito?: boolean; hasPasswordFieldFocused?: boolean }
  ): PrivacyFilterResult {
    if (context?.incognito) {
      return { allowed: false, reason: 'incognito-window' };
    }
    if (context?.hasPasswordFieldFocused) {
      return { allowed: false, reason: 'password-field' };
    }
    if (!rawUrl || typeof rawUrl !== 'string') {
      return { allowed: false, reason: 'empty-url' };
    }

    const lower = rawUrl.trim().toLowerCase();
    if (INTERNAL_SCHEMES.some((s) => lower.startsWith(s))) {
      return { allowed: false, reason: 'internal-scheme' };
    }

    const normalized = normalizeUrlForGraph(rawUrl);
    if (!normalized) {
      return { allowed: false, reason: 'invalid-url' };
    }

    if (SENSITIVE_URL_PATTERNS.some((re) => re.test(normalized))) {
      return { allowed: false, reason: 'sensitive-pattern' };
    }

    for (const rule of this.customExclusions) {
      if (normalized.toLowerCase().includes(rule)) {
        return { allowed: false, reason: `custom-exclusion:${rule}` };
      }
    }

    return { allowed: true };
  }
}
