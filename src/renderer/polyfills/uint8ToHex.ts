/**
 * Spec-compliant runtime polyfills for newer ES2025 built-ins used by pdfjs-dist v6+
 * when running inside Electron 35 / Chromium 134 (both renderer and Web Worker scopes).
 * Zero external dependencies.
 */
const HEX_TABLE: string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0')
);

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

type PolyfillUint8ArrayProto = Uint8Array & {
  toHex?: () => string;
  toBase64?: (options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }) => string;
};

const u8Proto = Uint8Array.prototype as unknown as PolyfillUint8ArrayProto;

if (typeof u8Proto.toHex !== 'function') {
  Object.defineProperty(Uint8Array.prototype, 'toHex', {
    value: function toHex(this: Uint8Array): string {
      let out = '';
      for (let i = 0; i < this.length; i++) {
        out += HEX_TABLE[this[i]];
      }
      return out;
    },
    writable: true,
    configurable: true,
  });
}

if (typeof u8Proto.toBase64 !== 'function') {
  Object.defineProperty(Uint8Array.prototype, 'toBase64', {
    value: function toBase64(
      this: Uint8Array,
      options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }
    ): string {
      const alphabet =
        options?.alphabet === 'base64url'
          ? BASE64_CHARS.slice(0, 62) + '-_'
          : BASE64_CHARS;
      const omitPadding = Boolean(options?.omitPadding);
      let out = '';
      for (let i = 0; i < this.length; i += 3) {
        const b0 = this[i];
        const b1 = i + 1 < this.length ? this[i + 1] : 0;
        const b2 = i + 2 < this.length ? this[i + 2] : 0;
        const triplet = (b0 << 16) | (b1 << 8) | b2;
        out += alphabet[(triplet >> 18) & 63];
        out += alphabet[(triplet >> 12) & 63];
        out += i + 1 < this.length ? alphabet[(triplet >> 6) & 63] : omitPadding ? '' : '=';
        out += i + 2 < this.length ? alphabet[triplet & 63] : omitPadding ? '' : '=';
      }
      return out;
    },
    writable: true,
    configurable: true,
  });
}

type PolyfillUint8ArrayCtor = typeof Uint8Array & {
  fromBase64?: (
    str: string,
    options?: { alphabet?: 'base64' | 'base64url'; lastChunkHandling?: 'loose' | 'strict' | 'stop-before-partial' }
  ) => Uint8Array;
  fromHex?: (str: string) => Uint8Array;
};

const u8Ctor = Uint8Array as unknown as PolyfillUint8ArrayCtor;

if (typeof u8Ctor.fromBase64 !== 'function') {
  Object.defineProperty(Uint8Array, 'fromBase64', {
    value: function fromBase64(str: string): Uint8Array {
      const cleaned = str.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
      if (typeof atob === 'function') {
        const bin = atob(cleaned);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
          out[i] = bin.charCodeAt(i);
        }
        return out;
      }
      // Pure JS fallback when atob is absent
      const padded = cleaned.replace(/=+$/, '');
      const len = Math.floor((padded.length * 3) / 4);
      const out = new Uint8Array(len);
      let j = 0;
      for (let i = 0; i < padded.length; i += 4) {
        const c0 = BASE64_CHARS.indexOf(padded[i]);
        const c1 = BASE64_CHARS.indexOf(padded[i + 1]);
        const c2 = i + 2 < padded.length ? BASE64_CHARS.indexOf(padded[i + 2]) : -1;
        const c3 = i + 3 < padded.length ? BASE64_CHARS.indexOf(padded[i + 3]) : -1;
        const triplet = (c0 << 18) | (c1 << 12) | ((c2 >= 0 ? c2 : 0) << 6) | (c3 >= 0 ? c3 : 0);
        if (j < len) out[j++] = (triplet >> 16) & 0xff;
        if (c2 >= 0 && j < len) out[j++] = (triplet >> 8) & 0xff;
        if (c3 >= 0 && j < len) out[j++] = triplet & 0xff;
      }
      return out;
    },
    writable: true,
    configurable: true,
  });
}

if (typeof u8Ctor.fromHex !== 'function') {
  Object.defineProperty(Uint8Array, 'fromHex', {
    value: function fromHex(str: string): Uint8Array {
      if (str.length % 2 !== 0) {
        throw new SyntaxError('Hex string must have an even length');
      }
      const out = new Uint8Array(str.length / 2);
      for (let i = 0; i < out.length; i++) {
        const byte = parseInt(str.slice(i * 2, i * 2 + 2), 16);
        if (Number.isNaN(byte)) {
          throw new SyntaxError('Invalid hex character');
        }
        out[i] = byte;
      }
      return out;
    },
    writable: true,
    configurable: true,
  });
}

// Map.prototype.getOrInsert / getOrInsertComputed (used by pdfjs-dist v6)
const mapProto = Map.prototype as unknown as {
  getOrInsert?: <K, V>(this: Map<K, V>, key: K, defaultValue: V) => V;
  getOrInsertComputed?: <K, V>(this: Map<K, V>, key: K, callback: (key: K) => V) => V;
};

if (typeof mapProto.getOrInsert !== 'function') {
  Object.defineProperty(Map.prototype, 'getOrInsert', {
    value: function getOrInsert<K, V>(this: Map<K, V>, key: K, defaultValue: V): V {
      if (this.has(key)) return this.get(key) as V;
      this.set(key, defaultValue);
      return defaultValue;
    },
    writable: true,
    configurable: true,
  });
}

if (typeof mapProto.getOrInsertComputed !== 'function') {
  Object.defineProperty(Map.prototype, 'getOrInsertComputed', {
    value: function getOrInsertComputed<K, V>(
      this: Map<K, V>,
      key: K,
      callback: (key: K) => V
    ): V {
      if (this.has(key)) return this.get(key) as V;
      const val = callback(key);
      this.set(key, val);
      return val;
    },
    writable: true,
    configurable: true,
  });
}

// WeakMap.prototype.getOrInsert / getOrInsertComputed (used by CanvasGraphics.#pathCaches & worker in pdfjs-dist v6)
const weakMapProto = WeakMap.prototype as unknown as {
  getOrInsert?: <K extends WeakKey, V>(this: WeakMap<K, V>, key: K, defaultValue: V) => V;
  getOrInsertComputed?: <K extends WeakKey, V>(this: WeakMap<K, V>, key: K, callback: (key: K) => V) => V;
};

if (typeof weakMapProto.getOrInsert !== 'function') {
  Object.defineProperty(WeakMap.prototype, 'getOrInsert', {
    value: function getOrInsert<K extends WeakKey, V>(this: WeakMap<K, V>, key: K, defaultValue: V): V {
      if (this.has(key)) return this.get(key) as V;
      this.set(key, defaultValue);
      return defaultValue;
    },
    writable: true,
    configurable: true,
  });
}

if (typeof weakMapProto.getOrInsertComputed !== 'function') {
  Object.defineProperty(WeakMap.prototype, 'getOrInsertComputed', {
    value: function getOrInsertComputed<K extends WeakKey, V>(
      this: WeakMap<K, V>,
      key: K,
      callback: (key: K) => V
    ): V {
      if (this.has(key)) return this.get(key) as V;
      const val = callback(key);
      this.set(key, val);
      return val;
    },
    writable: true,
    configurable: true,
  });
}

// Math.sumPrecise (used by pdfjs-dist v6)
const mathObj = Math as unknown as {
  sumPrecise?: (items: Iterable<number>) => number;
};

if (typeof mathObj.sumPrecise !== 'function') {
  Object.defineProperty(Math, 'sumPrecise', {
    value: function sumPrecise(items: Iterable<number>): number {
      let sum = 0;
      let comp = 0;
      for (const value of items) {
        const y = value - comp;
        const t = sum + y;
        comp = t - sum - y;
        sum = t;
      }
      return sum;
    },
    writable: true,
    configurable: true,
  });
}

export {};
