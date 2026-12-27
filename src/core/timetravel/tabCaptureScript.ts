/**
 * Lightweight, zero-dependency MAIN-world capture script for Kinesis Time-Travel Debugging.
 * Captures an initial pageload snapshot and streams batched DOM, CSS, Storage, Console,
 * and User Input events (with strict password/credit-card redaction) to `preload/tab.ts`.
 */
export interface TimeTravelCaptureOptions {
  /** When true, instrument all http(s) origins; otherwise auto-arm only dev origins until requested. */
  autoCaptureAll?: boolean;
}

export function buildTimeTravelCaptureScript(options?: TimeTravelCaptureOptions): string {
  const autoAll = options?.autoCaptureAll ? 'true' : 'false';
  return `(() => {
  if (window.__KINESIS_TT_INSTALLED__) return;
  if (!/^https?:$/i.test(location.protocol)) return;
  window.__KINESIS_TT_INSTALLED__ = true;

  const isDevOrigin = () => {
    const h = String(location.hostname || '').toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '0.0.0.0' || h === '::1' || h === '[::1]') return true;
    if (h.endsWith('.local') || h.endsWith('.localhost')) return true;
    if (location.port && location.port !== '80' && location.port !== '443') return true;
    return false;
  };

  const installCapture = () => {
    if (window.__KINESIS_TT_ACTIVE__) return;
    window.__KINESIS_TT_ACTIVE__ = true;

  const SENSITIVE_NAME_RE = /pass(word)?|pwd|secret|token|card|cvv|cvc|cc-|otp|ssn/i;
  const isSensitiveEl = (el) => {
    if (!el || el.nodeType !== 1) return false;
    const type = String(el.getAttribute && el.getAttribute('type') || '').toLowerCase();
    if (type === 'password') return true;
    const auto = String(el.getAttribute && el.getAttribute('autocomplete') || '');
    const name = String(el.getAttribute && el.getAttribute('name') || '');
    const id = String(el.id || '');
    return SENSITIVE_NAME_RE.test(auto) || SENSITIVE_NAME_RE.test(name) || SENSITIVE_NAME_RE.test(id);
  };

  const describeEl = (el) => {
    if (!el || el.nodeType !== 1) return String(el && el.nodeName || 'document').toLowerCase();
    if (el.id) return '#' + el.id;
    const tag = String(el.tagName || 'el').toLowerCase();
    const cls = typeof el.className === 'string'
      ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).join('.')
      : '';
    return cls ? tag + '.' + cls : tag;
  };

  const queue = [];
  let flushTimer = 0;

  const flush = () => {
    flushTimer = 0;
    if (queue.length === 0) return;
    const batch = queue.splice(0, 80);
    try {
      window.postMessage({ __kinesis_tt__: 'batch', events: batch }, '*');
    } catch {}
    if (queue.length > 0) flushTimer = setTimeout(flush, 120);
  };

  const push = (category, action, target, summary, payload) => {
    if (queue.length >= 240) queue.shift();
    queue.push({
      category,
      action,
      target: String(target || 'document').slice(0, 140),
      summary: String(summary || action).slice(0, 260),
      payload: payload || {},
      timestamp: Date.now(),
    });
    if (!flushTimer) flushTimer = setTimeout(flush, 90);
  };

  const readStorageMap = (store) => {
    const out = {};
    try {
      for (let i = 0; i < Math.min(store.length, 40); i++) {
        const k = store.key(i);
        if (!k) continue;
        out[k] = SENSITIVE_NAME_RE.test(k) ? '[redacted]' : String(store.getItem(k) || '').slice(0, 180);
      }
    } catch {}
    return out;
  };

  const captureBaseline = () => {
    const domNodes = {};
    try {
      const els = document.querySelectorAll('[id], main, header, nav, h1, form');
      for (let i = 0; i < Math.min(els.length, 60); i++) {
        const el = els[i];
        const key = describeEl(el);
        const attrs = {};
        if (el.attributes) {
          for (let j = 0; j < Math.min(el.attributes.length, 10); j++) {
            const a = el.attributes[j];
            attrs[a.name] = String(a.value || '').slice(0, 120);
          }
        }
        domNodes[key] = {
          tag: String(el.tagName || 'div').toLowerCase(),
          id: el.id || undefined,
          classes: typeof el.className === 'string'
            ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 8)
            : [],
          text: String(el.textContent || '').trim().slice(0, 120),
          attrs,
        };
      }
    } catch {}

    const cssVars = {};
    try {
      const cs = getComputedStyle(document.documentElement);
      for (let i = 0; i < Math.min(cs.length, 200); i++) {
        const prop = cs[i];
        if (prop && prop.startsWith('--')) {
          cssVars[prop] = cs.getPropertyValue(prop).trim().slice(0, 120);
        }
      }
    } catch {}

    const stylesheets = [];
    try {
      for (let i = 0; i < Math.min(document.styleSheets.length, 40); i++) {
        const ss = document.styleSheets[i];
        stylesheets.push(ss.href || ('inline-sheet-' + i));
      }
    } catch {}

    let cookies = [];
    try {
      cookies = document.cookie
        ? document.cookie.split(';').slice(0, 30).map((c) => {
            const idx = c.indexOf('=');
            const name = (idx === -1 ? c : c.slice(0, idx)).trim();
            return name + '=[present]';
          })
        : [];
    } catch {}

    try {
      window.postMessage({
        __kinesis_tt__: 'baseline',
        baseline: {
          url: location.href,
          title: document.title || location.hostname || location.href,
          capturedAt: Date.now(),
          viewport: { width: window.innerWidth, height: window.innerHeight },
          scroll: { x: window.scrollX || 0, y: window.scrollY || 0 },
          domNodes,
          cssVars,
          stylesheets,
          storage: {
            localStorage: readStorageMap(window.localStorage),
            sessionStorage: readStorageMap(window.sessionStorage),
            cookies,
          },
        },
      }, '*');
    } catch {}
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', captureBaseline, { once: true });
  } else {
    captureBaseline();
  }

  // 1. DOM Mutations (MutationObserver)
  try {
    const mo = new MutationObserver((records) => {
      for (let i = 0; i < Math.min(records.length, 25); i++) {
        const r = records[i];
        const target = describeEl(r.target);
        if (r.type === 'attributes') {
          const name = r.attributeName || 'attr';
          const value = r.target && r.target.getAttribute ? r.target.getAttribute(name) : null;
          push('dom', 'dom.attr', target, name + '=' + String(value ?? 'null').slice(0, 60), { name, value });
        } else if (r.type === 'characterData') {
          push('dom', 'dom.text', target, String(r.target && r.target.textContent || '').trim().slice(0, 80), {
            text: String(r.target && r.target.textContent || '').slice(0, 120),
          });
        } else if (r.type === 'childList') {
          for (let j = 0; j < Math.min(r.addedNodes.length, 4); j++) {
            const n = r.addedNodes[j];
            if (n.nodeType === 1) {
              push('dom', 'dom.insert', describeEl(n), 'inserted into ' + target, {
                tag: String(n.tagName || 'div').toLowerCase(),
                id: n.id || undefined,
              });
            }
          }
          for (let j = 0; j < Math.min(r.removedNodes.length, 4); j++) {
            const n = r.removedNodes[j];
            if (n.nodeType === 1) {
              push('dom', 'dom.remove', describeEl(n), 'removed from ' + target, {});
            }
          }
        }
      }
    });
    mo.observe(document.documentElement || document, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
  } catch {}

  // 2. CSS mutations (vars, rules, inline styles, class toggles)
  try {
    const origSetProp = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (prop, val, prio) {
      try {
        if (typeof prop === 'string' && prop.startsWith('--')) {
          push('css', 'css.var', prop, prop + ': ' + String(val || '').slice(0, 80), { value: val });
        } else if (typeof prop === 'string') {
          push('css', 'css.style', 'style', prop + ': ' + String(val || '').slice(0, 80), { property: prop, value: val });
        }
      } catch {}
      return origSetProp.call(this, prop, val, prio);
    };
  } catch {}

  try {
    const origInsertRule = CSSStyleSheet.prototype.insertRule;
    CSSStyleSheet.prototype.insertRule = function (rule, index) {
      try {
        push('css', 'css.rule', 'stylesheet', String(rule).slice(0, 120), { rule: String(rule).slice(0, 180) });
      } catch {}
      return origInsertRule.call(this, rule, index);
    };
  } catch {}

  try {
    const origAdd = DOMTokenList.prototype.add;
    const origRemove = DOMTokenList.prototype.remove;
    DOMTokenList.prototype.add = function (...tokens) {
      try {
        if (tokens.length) push('css', 'css.class', 'classList', '+ ' + tokens.join(' '), { className: tokens[0], op: 'add' });
      } catch {}
      return origAdd.apply(this, tokens);
    };
    DOMTokenList.prototype.remove = function (...tokens) {
      try {
        if (tokens.length) push('css', 'css.class', 'classList', '- ' + tokens.join(' '), { className: tokens[0], op: 'remove' });
      } catch {}
      return origRemove.apply(this, tokens);
    };
  } catch {}

  // 3. Storage hooks (localStorage / sessionStorage / cookies)
  try {
    const origSetItem = Storage.prototype.setItem;
    const origRemoveItem = Storage.prototype.removeItem;
    const origClear = Storage.prototype.clear;
    const scopeOf = (s) => (s === window.sessionStorage ? 'sessionStorage' : 'localStorage');
    Storage.prototype.setItem = function (key, value) {
      const scope = scopeOf(this);
      const safe = SENSITIVE_NAME_RE.test(String(key)) ? '[redacted]' : String(value).slice(0, 180);
      push('storage', 'storage.set', scope + ':' + key, scope + '.' + key + ' = ' + safe, { scope, key, value: safe });
      return origSetItem.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key) {
      const scope = scopeOf(this);
      push('storage', 'storage.remove', scope + ':' + key, 'removed ' + scope + '.' + key, { scope, key });
      return origRemoveItem.call(this, key);
    };
    Storage.prototype.clear = function () {
      const scope = scopeOf(this);
      push('storage', 'storage.clear', scope, 'cleared ' + scope, { scope });
      return origClear.call(this);
    };
  } catch {}

  try {
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
    if (desc && desc.set) {
      Object.defineProperty(Document.prototype, 'cookie', {
        configurable: true,
        get: desc.get,
        set(value) {
          try {
            const raw = String(value || '');
            const eq = raw.indexOf('=');
            const name = (eq === -1 ? raw : raw.slice(0, eq)).trim();
            push('storage', 'storage.cookie', 'cookie:' + name, 'cookie ' + name + ' updated', {
              scope: 'cookie',
              key: name,
              value: '[present]',
            });
          } catch {}
          return desc.set.call(this, value);
        },
      });
    }
  } catch {}

  // 4. Console & runtime error hooks
  ['log', 'info', 'warn', 'error'].forEach((level) => {
    const orig = console[level];
    if (typeof orig !== 'function') return;
    console[level] = function (...args) {
      try {
        const msg = args.map((a) => (typeof a === 'string' ? a : String(a))).join(' ').slice(0, 220);
        push('console', 'console.' + level, 'console:' + level, msg, { level });
      } catch {}
      return orig.apply(this, args);
    };
  });
  window.addEventListener('error', (e) => {
    push('console', 'console.error', 'window:error', String(e.message || 'Uncaught error'), { level: 'error' });
  });
  window.addEventListener('unhandledrejection', (e) => {
    push('console', 'console.error', 'promise:rejection', String(e.reason || 'Unhandled rejection'), { level: 'error' });
  });

  // 5. User Input hooks (with password & card redaction)
  document.addEventListener('click', (e) => {
    const target = describeEl(e.target);
    push('input', 'input.click', target, 'click on ' + target, { x: e.clientX, y: e.clientY });
  }, { capture: true, passive: true });

  document.addEventListener('keydown', (e) => {
    const sensitive = isSensitiveEl(e.target);
    push('input', 'input.keydown', describeEl(e.target), sensitive ? 'key [redacted]' : 'key ' + e.key, {
      key: sensitive ? '[redacted]' : e.key,
    });
  }, { capture: true, passive: true });

  document.addEventListener('change', (e) => {
    const sensitive = isSensitiveEl(e.target);
    const val = sensitive ? '[redacted]' : String(e.target && e.target.value || '').slice(0, 120);
    push('input', 'input.change', describeEl(e.target), 'change ' + val, { value: val });
  }, { capture: true, passive: true });

  document.addEventListener('focusin', (e) => {
    push('input', 'input.focus', describeEl(e.target), 'focus ' + describeEl(e.target), {});
  }, { capture: true, passive: true });

  let scrollTimer = 0;
  window.addEventListener('scroll', () => {
    if (scrollTimer) return;
    scrollTimer = setTimeout(() => {
      scrollTimer = 0;
      push('input', 'input.scroll', 'window', 'scroll ' + Math.round(window.scrollX) + ',' + Math.round(window.scrollY), {
        x: Math.round(window.scrollX),
        y: Math.round(window.scrollY),
      });
    }, 250);
  }, { passive: true });
  };

  window.__KINESIS_TT_ARM__ = installCapture;
  if (${autoAll} || isDevOrigin()) {
    installCapture();
  }
})();`;
}
