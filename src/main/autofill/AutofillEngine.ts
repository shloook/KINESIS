import crypto from 'node:crypto';
import type {
  AutofillProfile,
  AutofillProfileInput,
  AutofillUndoEntry,
} from '@shared/features';
import {
  CryptoStore,
  EphemeralKeyBackend,
  SafeStorageKeyBackend,
  type SafeStorageLike,
} from '@engine/storage/crypto-store';

/**
 * Pure heuristic field matcher mapping common HTML input signals to profile keys.
 * Never touches hidden, disabled, readonly, password, or CSRF/token inputs.
 */
export function matchProfileFieldKey(descriptor: {
  type?: string;
  name?: string;
  id?: string;
  autocomplete?: string;
  placeholder?: string;
  label?: string;
}): keyof Omit<AutofillProfile, 'id' | 'label' | 'updatedAt'> | null {
  const type = (descriptor.type ?? 'text').toLowerCase();
  if (['hidden', 'password', 'file', 'submit', 'button', 'checkbox', 'radio', 'range', 'color', 'reset', 'image'].includes(type)) {
    return null;
  }

  const ac = (descriptor.autocomplete ?? '').toLowerCase().trim();
  const autoMap: Record<string, keyof Omit<AutofillProfile, 'id' | 'label' | 'updatedAt'>> = {
    name: 'fullName',
    'given-name': 'firstName',
    'family-name': 'lastName',
    email: 'email',
    tel: 'phone',
    'tel-national': 'phone',
    organization: 'company',
    'street-address': 'address',
    'address-line1': 'address',
    'address-level2': 'city',
    'address-level1': 'state',
    'postal-code': 'postalCode',
    country: 'country',
    'country-name': 'country',
    username: 'username',
    url: 'website',
  };
  if (ac && autoMap[ac]) return autoMap[ac];

  const signal = `${descriptor.name ?? ''} ${descriptor.id ?? ''} ${descriptor.placeholder ?? ''} ${descriptor.label ?? ''}`
    .toLowerCase()
    .replace(/[_\-.]+/g, ' ');
  if (/csrf|nonce|captcha|otp|pin|cvv|cvc|card|ssn|token|secret/i.test(signal)) return null;

  if (type === 'email' || /\be-?mail\b/.test(signal)) return 'email';
  if (type === 'tel' || /\b(phone|mobile|tel|telephone)\b/.test(signal)) return 'phone';
  if (/\b(first[\s_-]?name|fname|given[\s_-]?name)\b/.test(signal)) return 'firstName';
  if (/\b(last[\s_-]?name|lname|surname|family[\s_-]?name)\b/.test(signal)) return 'lastName';
  if (/\b(full[\s_-]?name|your[\s_-]?name|\bname\b)\b/.test(signal) && !/user|company|org|file|city|state|card/.test(signal)) return 'fullName';
  if (/\b(company|organization|employer|org)\b/.test(signal)) return 'company';
  if (/\b(street|address|addr|line1)\b/.test(signal)) return 'address';
  if (/\b(city|town|locality)\b/.test(signal)) return 'city';
  if (/\b(state|province|region)\b/.test(signal)) return 'state';
  if (/\b(zip|postal|postcode)\b/.test(signal)) return 'postalCode';
  if (/\bcountry\b/.test(signal)) return 'country';
  if (/\b(username|user[\s_-]?id|handle)\b/.test(signal)) return 'username';
  if (type === 'url' || /\b(website|homepage|portfolio|site)\b/.test(signal)) return 'website';

  return null;
}

/**
 * Generates an in-page completion script that heuristically matches visible inputs,
 * sets values with native + React/Vue events, and captures exact previous values
 * for single-step undo restoration.
 */
export function buildAutofillInjectScript(profile: AutofillProfile): string {
  const safeProfileJson = JSON.stringify({
    fullName: profile.fullName,
    firstName: profile.firstName,
    lastName: profile.lastName,
    email: profile.email,
    phone: profile.phone,
    company: profile.company,
    address: profile.address,
    city: profile.city,
    state: profile.state,
    postalCode: profile.postalCode,
    country: profile.country,
    username: profile.username,
    website: profile.website,
  });

  return `(() => {
    const profile = ${safeProfileJson};
    const autoMap = {
      name: 'fullName',
      'given-name': 'firstName',
      'family-name': 'lastName',
      email: 'email',
      tel: 'phone',
      'tel-national': 'phone',
      organization: 'company',
      'street-address': 'address',
      'address-line1': 'address',
      'address-level2': 'city',
      'address-level1': 'state',
      'postal-code': 'postalCode',
      country: 'country',
      'country-name': 'country',
      username: 'username',
      url: 'website'
    };

    const labelFor = (el) => {
      if (el.id) {
        const lbl = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lbl) return lbl.textContent || '';
      }
      const parentLabel = el.closest && el.closest('label');
      return parentLabel ? parentLabel.textContent || '' : '';
    };

    const matchKey = (el) => {
      const type = (el.getAttribute('type') || el.tagName || 'text').toLowerCase();
      if (['hidden','password','file','submit','button','checkbox','radio','range','color','reset','image'].includes(type)) return null;
      const ac = (el.getAttribute('autocomplete') || '').toLowerCase().trim();
      if (ac && autoMap[ac]) return autoMap[ac];
      const signal = [el.getAttribute('name'), el.getAttribute('id'), el.getAttribute('placeholder'), el.getAttribute('aria-label'), labelFor(el)].join(' ').toLowerCase().replace(/[_\\-.]+/g, ' ');
      if (/csrf|nonce|captcha|otp|pin|cvv|cvc|card|ssn|token|secret/i.test(signal)) return null;
      if (type === 'email' || /\\be-?mail\\b/.test(signal)) return 'email';
      if (type === 'tel' || /\\b(phone|mobile|tel|telephone)\\b/.test(signal)) return 'phone';
      if (/\\b(first[\\s_-]?name|fname|given[\\s_-]?name)\\b/.test(signal)) return 'firstName';
      if (/\\b(last[\\s_-]?name|lname|surname|family[\\s_-]?name)\\b/.test(signal)) return 'lastName';
      if (/\\b(full[\\s_-]?name|your[\\s_-]?name|\\bname\\b)\\b/.test(signal) && !/user|company|org|file|city|state|card/.test(signal)) return 'fullName';
      if (/\\b(company|organization|employer|org)\\b/.test(signal)) return 'company';
      if (/\\b(street|address|addr|line1)\\b/.test(signal)) return 'address';
      if (/\\b(city|town|locality)\\b/.test(signal)) return 'city';
      if (/\\b(state|province|region)\\b/.test(signal)) return 'state';
      if (/\\b(zip|postal|postcode)\\b/.test(signal)) return 'postalCode';
      if (/\\bcountry\\b/.test(signal)) return 'country';
      if (/\\b(username|user[\\s_-]?id|handle)\\b/.test(signal)) return 'username';
      if (type === 'url' || /\\b(website|homepage|portfolio|site)\\b/.test(signal)) return 'website';
      return null;
    };

    const setReactSafeValue = (el, val) => {
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, val);
      else el.value = val;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const fields = Array.from(document.querySelectorAll('input, textarea, select'));
    const undo = [];
    const matched = [];
    let idx = 0;

    for (const el of fields) {
      if (el.disabled || el.readOnly) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      const key = matchKey(el);
      if (!key) continue;
      const val = profile[key];
      if (!val) continue;

      const marker = 'kinesis-af-' + (++idx);
      el.setAttribute('data-kinesis-af-id', marker);
      undo.push({
        selector: '[data-kinesis-af-id="' + marker + '"]',
        previousValue: String(el.value || ''),
        fieldKey: key
      });
      setReactSafeValue(el, val);
      matched.push(key);
    }

    return { undo, matched };
  })();`;
}

export function buildUndoAutofillScript(entries: AutofillUndoEntry[]): string {
  const safeEntries = JSON.stringify(entries);
  return `(() => {
    const entries = ${safeEntries};
    let restored = 0;
    for (const item of entries) {
      const el = document.querySelector(item.selector);
      if (!el) continue;
      const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, item.previousValue);
      else el.value = item.previousValue;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.removeAttribute('data-kinesis-af-id');
      restored++;
    }
    return restored;
  })();`;
}

export class AutofillEngine {
  private readonly store: CryptoStore;
  private profiles: AutofillProfile[] = [];
  private loaded = false;
  private lastUndo: { tabId: string; entries: AutofillUndoEntry[] } | null = null;

  constructor(
    storageDir: string,
    safeStorage?: SafeStorageLike,
    ephemeralForTests = false,
    deferLoad = false
  ) {
    const backend = ephemeralForTests
      ? new EphemeralKeyBackend()
      : new SafeStorageKeyBackend(storageDir, safeStorage);
    // Use isolated filename inside the directory so it doesn't collide with memory graph DB.
    this.store = new CryptoStore(storageDir, backend);
    (this.store as unknown as { dbFilePath: string }).dbFilePath = `${storageDir}/autofill-profiles.enc`;
    if (!deferLoad) {
      this.ensureLoaded();
    }
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    const loaded = this.store.readEncryptedJson<{ profiles: AutofillProfile[] }>();
    if (loaded.data && Array.isArray(loaded.data.profiles)) {
      this.profiles = loaded.data.profiles;
    }
  }

  getKeyBackendName(): string {
    return this.store.getKeyBackendName();
  }

  listProfiles(): AutofillProfile[] {
    this.ensureLoaded();
    return this.profiles;
  }

  saveProfile(input: AutofillProfileInput & { id?: string }): AutofillProfile[] {
    this.ensureLoaded();
    const now = Date.now();
    if (input.id) {
      const idx = this.profiles.findIndex((p) => p.id === input.id);
      if (idx !== -1) {
        const next = [...this.profiles];
        next[idx] = { ...input, id: input.id, updatedAt: now };
        this.profiles = next;
        this.persist();
        return this.profiles;
      }
    }

    const created: AutofillProfile = {
      ...input,
      id: `af_${crypto.randomUUID().slice(0, 8)}`,
      updatedAt: now,
    };
    this.profiles = [...this.profiles, created];
    this.persist();
    return this.profiles;
  }

  deleteProfile(id: string): AutofillProfile[] {
    this.ensureLoaded();
    this.profiles = this.profiles.filter((p) => p.id !== id);
    this.persist();
    return this.profiles;
  }

  getProfileById(id: string): AutofillProfile | undefined {
    this.ensureLoaded();
    return this.profiles.find((p) => p.id === id);
  }

  recordUndo(tabId: string, entries: AutofillUndoEntry[]): void {
    this.lastUndo = entries.length > 0 ? { tabId, entries } : null;
  }

  consumeUndo(): { tabId: string; entries: AutofillUndoEntry[] } | null {
    const snap = this.lastUndo;
    this.lastUndo = null;
    return snap;
  }

  hasUndo(): boolean {
    return this.lastUndo !== null && this.lastUndo.entries.length > 0;
  }

  private persist(): void {
    this.store.writeEncryptedJson({ profiles: this.profiles });
  }
}
