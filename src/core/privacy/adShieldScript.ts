/**
 * Document-start MAIN-world cosmetic ad-hiding & YouTube pre-roll/mid-roll sanitizer.
 * - Executes in the page's MAIN world via CEF `OnContextCreated` before inline scripts boot.
 * - Recursively strips `adPlacements`, `playerAds`, `adSlots`, `adBreakParams`, and
 *   `playerConfig.adsConfig` from `ytInitialPlayerResponse` and `/youtubei/v1/player`
 *   payloads (via `fetch`, `XMLHttpRequest`, and `Response.prototype.json`).
 * - Leaves `streamingData`, `videoDetails`, `captions`, and playback tokens untouched.
 * - Zero double-wrapping across SPA transitions (`yt-navigate-start` / `yt-navigate-finish`).
 * - Strictly Trusted-Types / CSP safe (no `eval`, no `innerHTML`).
 * - Logs diagnostics strictly to `console.debug` / `window.__KINESIS_YT_AD_DIAG__`.
 */
export function buildAdShieldScript(
  enabled: boolean,
  cosmeticCss: string,
  allowlist: string[]
): string {
  if (!enabled) return '';

  const safeAllow = JSON.stringify(
    allowlist.map((d) => d.trim().toLowerCase().replace(/^www\./, '')).filter(Boolean)
  );
  const safeCss = JSON.stringify(cosmeticCss);

  return `(() => {
  if (window.__KINESIS_AD_SHIELD__) return;
  const proto = String((location && location.protocol) || '');
  if (proto && proto !== 'http:' && proto !== 'https:') return;
  window.__KINESIS_AD_SHIELD__ = true;

  const allowlist = ${safeAllow};
  const host = String((location && location.hostname) || '').toLowerCase();
  if (!host || allowlist.some((d) => host === d || host.endsWith('.' + d))) return;

  const cssText = ${safeCss};
  const ytMaskCss = (host === 'youtube.com' || host.endsWith('.youtube.com'))
    ? '\\n#movie_player.ad-showing video,#movie_player.ad-interrupting video,.html5-video-player.ad-showing video,.html5-video-player.ad-interrupting video{opacity:0 !important;visibility:hidden !important;}'
    : '';
  const injectCss = () => {
    try {
      const fullCss = (cssText || '') + ytMaskCss;
      if (!fullCss || document.getElementById('__kinesis_ad_hide_css__')) return;
      const root = document.head || document.documentElement;
      if (!root) return;
      const style = document.createElement('style');
      style.id = '__kinesis_ad_hide_css__';
      style.textContent = fullCss;
      root.appendChild(style);
    } catch {}
  };

  if (document.documentElement) {
    injectCss();
  } else {
    document.addEventListener('DOMContentLoaded', injectCss, { once: true });
  }

  if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
    const AD_KEYS = ['adPlacements', 'playerAds', 'adSlots', 'adBreakParams'];
    const PLAYER_ENDPOINT_RE = /\\/youtubei\\/v1\\/player(?:\\?|#|$)/;
    const MAX_STRIP_DEPTH = 5;
    let lastReportAt = 0;

    const diag = (window.__KINESIS_YT_AD_DIAG__ = window.__KINESIS_YT_AD_DIAG__ || {
      mainWorldAttached: true,
      strippedPayloads: 0,
      lastClearMs: null,
      activeAd: false,
      hooks: { initialPlayer: false, fetch: false, xhr: false, responseJson: false },
    });
    diag.mainWorldAttached = true;

    const debugLog = (msg, detail) => {
      try {
        if (typeof console !== 'undefined' && typeof console.debug === 'function') {
          console.debug('[kinesis-yt-ad]', msg, detail !== undefined ? detail : '');
        }
      } catch {}
    };

    const reportSkip = (rule) => {
      const now = Date.now();
      if (now - lastReportAt < 1200) return;
      lastReportAt = now;
      try {
        window.postMessage({
          __kinesis_shield__: 'blocked',
          url: location.href,
          resourceType: 'ad-skip',
          category: 'ad',
          rule,
        }, '*');
      } catch {}
    };

    const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

    const stripAdFieldsRecursive = (obj, depth, seen) => {
      if (!isPlainObject(obj) || depth > MAX_STRIP_DEPTH || seen.has(obj)) return false;
      seen.add(obj);
      let stripped = false;

      for (let i = 0; i < AD_KEYS.length; i++) {
        const key = AD_KEYS[i];
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
          try {
            delete obj[key];
            stripped = true;
          } catch (err) {
            debugLog('Failed deleting ' + key, err && err.message);
          }
        }
      }

      if (
        Object.prototype.hasOwnProperty.call(obj, 'playerConfig') &&
        isPlainObject(obj.playerConfig) &&
        Object.prototype.hasOwnProperty.call(obj.playerConfig, 'adsConfig')
      ) {
        try {
          delete obj.playerConfig.adsConfig;
          stripped = true;
        } catch (err) {
          debugLog('Failed deleting playerConfig.adsConfig', err && err.message);
        }
      }

      // Recurse strictly into nested player-response wrappers (never touch streamingData/videoDetails/captions)
      const NESTED_KEYS = ['playerResponse', 'response', 'embeddedPlayerResponse'];
      for (let i = 0; i < NESTED_KEYS.length; i++) {
        const nk = NESTED_KEYS[i];
        if (Object.prototype.hasOwnProperty.call(obj, nk) && isPlainObject(obj[nk])) {
          if (stripAdFieldsRecursive(obj[nk], depth + 1, seen)) stripped = true;
        }
      }
      return stripped;
    };

    const sanitizePayload = (payload, source) => {
      try {
        const seen = typeof WeakSet === 'function' ? new WeakSet() : new Set();
        const didStrip = stripAdFieldsRecursive(payload, 0, seen);
        if (didStrip) {
          diag.strippedPayloads += 1;
          debugLog('stripped ' + source, { count: diag.strippedPayloads });
          reportSkip('shield:yt-' + source + '-strip');
        }
        return didStrip;
      } catch (err) {
        debugLog('sanitize error (' + source + ')', err && err.message);
        return false;
      }
    };

    const isPlayerEndpoint = (rawUrl) => {
      try {
        return PLAYER_ENDPOINT_RE.test(String(rawUrl || ''));
      } catch {
        return false;
      }
    };

    const strippedResponses = typeof WeakSet === 'function' ? new WeakSet() : null;

    // 1a. Intercept window.ytInitialPlayerResponse before player init
    if (!diag.hooks.initialPlayer) {
      try {
        let currentPlayerResponse = window.ytInitialPlayerResponse;
        if (isPlainObject(currentPlayerResponse)) {
          sanitizePayload(currentPlayerResponse, 'initial-player');
        }
        const existingDesc = Object.getOwnPropertyDescriptor(window, 'ytInitialPlayerResponse');
        if (!existingDesc || existingDesc.configurable !== false) {
          Object.defineProperty(window, 'ytInitialPlayerResponse', {
            configurable: true,
            enumerable: true,
            get() {
              return currentPlayerResponse;
            },
            set(val) {
              if (isPlainObject(val)) {
                sanitizePayload(val, 'initial-player');
              }
              currentPlayerResponse = val;
            },
          });
          diag.hooks.initialPlayer = true;
        }
      } catch (err) {
        debugLog('Unable to hook ytInitialPlayerResponse', err && err.message);
      }
    }

    // 1b. Intercept Response.prototype.json for /youtubei/v1/player (catches aliased fetch/cache reads)
    if (!diag.hooks.responseJson) {
      try {
        if (typeof Response === 'function' && Response.prototype && typeof Response.prototype.json === 'function') {
          const origJson = Response.prototype.json;
          Response.prototype.json = function () {
            const p = origJson.apply(this, arguments);
            if (!this || !isPlayerEndpoint(this.url) || (strippedResponses && strippedResponses.has(this))) {
              return p;
            }
            return p.then((data) => {
              if (isPlainObject(data)) sanitizePayload(data, 'response-json');
              return data;
            });
          };
          diag.hooks.responseJson = true;
        }
      } catch (err) {
        debugLog('Unable to hook Response.prototype.json', err && err.message);
      }
    }

    // 1c. Intercept window.fetch for /youtubei/v1/player
    if (!diag.hooks.fetch) {
      try {
        if (typeof window.fetch === 'function' && typeof Response === 'function') {
          const origFetch = window.fetch;
          window.fetch = function (input) {
            let url = '';
            try {
              url = typeof input === 'string'
                ? input
                : (input && typeof input.url === 'string' ? input.url : String(input || ''));
            } catch {}
            if (!isPlayerEndpoint(url)) {
              return origFetch.apply(this, arguments);
            }
            return origFetch.apply(this, arguments).then((res) => {
              if (!res || !res.ok || typeof res.clone !== 'function') return res;
              return res
                .clone()
                .json()
                .then((data) => {
                  if (!sanitizePayload(data, 'player-fetch')) return res;
                  const headers = new Headers(res.headers);
                  headers.delete('content-length');
                  headers.delete('content-encoding');
                  const cleanRes = new Response(JSON.stringify(data), {
                    status: res.status,
                    statusText: res.statusText,
                    headers,
                  });
                  if (strippedResponses) strippedResponses.add(cleanRes);
                  return cleanRes;
                })
                .catch((err) => {
                  debugLog('Player fetch pass-through', err && err.message);
                  return res;
                });
            });
          };
          diag.hooks.fetch = true;
        }
      } catch (err) {
        debugLog('Unable to hook fetch', err && err.message);
      }
    }

    // 1d. Intercept XMLHttpRequest for /youtubei/v1/player
    if (!diag.hooks.xhr) {
      try {
        if (typeof XMLHttpRequest === 'function' && XMLHttpRequest.prototype && XMLHttpRequest.prototype.open) {
          const origOpen = XMLHttpRequest.prototype.open;
          XMLHttpRequest.prototype.open = function (method, url) {
            try {
              if (isPlayerEndpoint(url)) {
                let lastRaw = null;
                let lastCleanedText = null;
                let lastCleanedObj = null;

                const protoTextDesc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'responseText');
                const protoRespDesc = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response');

                if (protoTextDesc && protoTextDesc.get) {
                  Object.defineProperty(this, 'responseText', {
                    configurable: true,
                    get: () => {
                      const raw = protoTextDesc.get.call(this);
                      if (typeof raw !== 'string' || raw.length === 0) return raw;
                      if (raw === lastRaw && lastCleanedText !== null) return lastCleanedText;
                      try {
                        const parsed = JSON.parse(raw);
                        if (sanitizePayload(parsed, 'player-xhr')) {
                          lastRaw = raw;
                          lastCleanedObj = parsed;
                          lastCleanedText = JSON.stringify(parsed);
                          return lastCleanedText;
                        }
                      } catch (err) {
                        debugLog('Player XHR text pass-through', err && err.message);
                      }
                      lastRaw = raw;
                      lastCleanedText = raw;
                      return raw;
                    },
                  });
                }

                if (protoRespDesc && protoRespDesc.get) {
                  Object.defineProperty(this, 'response', {
                    configurable: true,
                    get: () => {
                      const raw = protoRespDesc.get.call(this);
                      if (typeof raw === 'string' && raw.length > 0) {
                        if (raw === lastRaw && lastCleanedText !== null) return lastCleanedText;
                        try {
                          const parsed = JSON.parse(raw);
                          if (sanitizePayload(parsed, 'player-xhr')) {
                            lastRaw = raw;
                            lastCleanedObj = parsed;
                            lastCleanedText = JSON.stringify(parsed);
                            return lastCleanedText;
                          }
                        } catch (err) {
                          debugLog('Player XHR resp pass-through', err && err.message);
                        }
                      } else if (isPlainObject(raw)) {
                        if (raw === lastCleanedObj) return raw;
                        sanitizePayload(raw, 'player-xhr');
                        lastCleanedObj = raw;
                      }
                      return raw;
                    },
                  });
                }
              }
            } catch (err) {
              debugLog('Unable to hook XHR player request', err && err.message);
            }
            return origOpen.apply(this, arguments);
          };
          diag.hooks.xhr = true;
        }
      } catch (err) {
        debugLog('Unable to hook XMLHttpRequest', err && err.message);
      }
    }

    debugLog('MAIN-world hooks attached', diag.hooks);

    // 2. Zero-Lag Mid-Roll Recovery & Chapter/Timeline Continuity
    const SKIP_SELECTOR =
      '.ytp-ad-skip-button, .ytp-ad-skip-button-modern, .ytp-skip-ad-button, .ytp-ad-overlay-close-button, button[id^="skip-button"]';

    const adState = {
      active: false,
      startedAt: 0,
      savedMute: null,
      savedVolume: null,
      savedRate: null,
      savedOpacity: null,
      lastSeekedDuration: -1,
      skipTimer: 0,
    };

    const MASK_ID = '__kinesis_ad_mask__';

    const showAdMask = (player, video) => {
      try {
        if (video) {
          video.style.opacity = '0';
          video.style.visibility = 'hidden';
        }
        if (player && !document.getElementById(MASK_ID) && typeof document.createElement === 'function') {
          const mask = document.createElement('div');
          mask.id = MASK_ID;
          mask.setAttribute('aria-hidden', 'true');
          mask.style.cssText =
            'position:absolute;inset:0;background:#12141a;z-index:25;pointer-events:none;';
          player.appendChild(mask);
        }
      } catch (err) {
        debugLog('Failed applying ad mask', err && err.message);
      }
    };

    const hideAdMask = (video) => {
      try {
        const mask = document.getElementById(MASK_ID);
        if (mask && typeof mask.remove === 'function') mask.remove();
        if (video) {
          video.style.opacity = adState.savedOpacity !== null ? adState.savedOpacity : '';
          video.style.visibility = '';
        }
      } catch (err) {
        debugLog('Failed removing ad mask', err && err.message);
      }
    };

    let sweepTimer = 0;
    let attachedPlayer = null;
    let attachedVideo = null;
    let playerObserver = null;
    let mountObserver = null;

    const nowMs = () =>
      typeof performance !== 'undefined' && typeof performance.now === 'function'
        ? performance.now()
        : Date.now();

    const isAdShowing = (player) =>
      !!(
        player &&
        (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting'))
      );

    const clearSkipTimer = () => {
      if (adState.skipTimer) {
        clearTimeout(adState.skipTimer);
        adState.skipTimer = 0;
      }
    };

    const restoreVideoState = (video, reason) => {
      clearSkipTimer();
      hideAdMask(video);
      if (
        !adState.active &&
        adState.savedMute === null &&
        adState.savedVolume === null &&
        adState.savedRate === null &&
        adState.savedOpacity === null
      ) {
        return;
      }
      const elapsed = adState.active && adState.startedAt > 0 ? Math.round(nowMs() - adState.startedAt) : null;
      if (elapsed !== null) {
        diag.lastClearMs = elapsed;
        debugLog('ad cleared (' + reason + ')', { clearMs: elapsed });
      }
      diag.activeAd = false;
      adState.active = false;
      adState.startedAt = 0;
      adState.lastSeekedDuration = -1;
      if (video) {
        try {
          if (adState.savedMute !== null) video.muted = adState.savedMute;
          if (adState.savedVolume !== null) video.volume = adState.savedVolume;
          if (adState.savedRate !== null) video.playbackRate = adState.savedRate;
          video.style.opacity = adState.savedOpacity !== null ? adState.savedOpacity : '';
          video.style.visibility = '';
        } catch (err) {
          debugLog('Failed restoring video state', err && err.message);
        }
      }
      adState.savedMute = null;
      adState.savedVolume = null;
      adState.savedRate = null;
      adState.savedOpacity = null;
    };

    const clickSkipButtons = (player) => {
      const scope = player || document;
      const skipBtns = scope.querySelectorAll(SKIP_SELECTOR);
      let clicked = false;
      for (let i = 0; i < skipBtns.length; i++) {
        const btn = skipBtns[i];
        if (btn && !btn.disabled && !btn.hidden && btn.getAttribute('aria-hidden') !== 'true') {
          try {
            btn.click();
            clicked = true;
            reportSkip('shield:yt-skip-button');
          } catch (err) {
            debugLog('Skip button click failed', err && err.message);
          }
        }
      }
      return clicked;
    };

    const advanceAdVideo = (player, video) => {
      if (!video || !isAdShowing(player)) return;
      try {
        // Mask video and mute immediately; never raise playbackRate above 1 during visible ads.
        showAdMask(player, video);
        video.muted = true;
        if (typeof video.volume === 'number' && video.volume > 0) video.volume = 0;
        const dur = video.duration;
        if (Number.isFinite(dur) && dur > 0) {
          // Guard against endless ended->reload loops for the exact same ad duration
          if (adState.lastSeekedDuration !== dur && video.currentTime < dur - 0.05) {
            adState.lastSeekedDuration = dur;
            video.currentTime = dur;
            reportSkip('shield:yt-ad-fastforward');
          }
        }
      } catch (err) {
        debugLog('Ad advance failed', err && err.message);
      }
    };

    const handleAdTick = (player, video) => {
      if (!adState.active) {
        adState.active = true;
        adState.startedAt = nowMs();
        adState.lastSeekedDuration = -1;
        adState.savedMute = video ? Boolean(video.muted) : null;
        adState.savedVolume = video && typeof video.volume === 'number' ? video.volume : null;
        adState.savedRate = video ? (video.playbackRate || 1) : null;
        adState.savedOpacity = video && video.style ? String(video.style.opacity || '') : '';
        diag.activeAd = true;
      }

      // 1. Immediately mask video, mute audio, click skip buttons, and seek past finite ad once
      clickSkipButtons(player);
      advanceAdVideo(player, video);

      // 2. Retry skip/seek once after 250ms if still showing (still masked, no speedup flash)
      if (!adState.skipTimer) {
        adState.skipTimer = setTimeout(() => {
          adState.skipTimer = 0;
          if (!isAdShowing(attachedPlayer)) {
            restoreVideoState(attachedVideo, 'timer-clear');
            return;
          }
          clickSkipButtons(attachedPlayer);
          advanceAdVideo(attachedPlayer, attachedVideo);
        }, 250);
      }
    };

    const sweep = () => {
      sweepTimer = 0;
      try {
        if (!document.getElementById('__kinesis_ad_hide_css__')) injectCss();

        const player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
        if (!player) return;

        if (player !== attachedPlayer && typeof MutationObserver !== 'undefined') {
          attachedPlayer = player;
          if (playerObserver) playerObserver.disconnect();
          playerObserver = new MutationObserver(() => sweep());
          playerObserver.observe(player, { attributes: true, attributeFilter: ['class'] });
          if (mountObserver) {
            mountObserver.disconnect();
            mountObserver = null;
          }
        }

        const video = player.querySelector('video.html5-main-video') || player.querySelector('video');
        if (video && video !== attachedVideo) {
          attachedVideo = video;
          const onAdGuard = () => {
            if (!isAdShowing(attachedPlayer)) {
              if (adState.active) restoreVideoState(video, 'guard-clear');
              return;
            }
            clickSkipButtons(attachedPlayer);
            advanceAdVideo(attachedPlayer, video);
          };
          video.addEventListener('timeupdate', onAdGuard, { passive: true });
          video.addEventListener('ratechange', onAdGuard, { passive: true });
          video.addEventListener('durationchange', onAdGuard, { passive: true });
          video.addEventListener('loadedmetadata', onAdGuard, { passive: true });
        }

        if (isAdShowing(player) && video) {
          handleAdTick(player, video);
        } else {
          clickSkipButtons(player);
          if (adState.active || adState.savedMute !== null || adState.savedVolume !== null || adState.savedRate !== null) {
            restoreVideoState(video || attachedVideo, 'ad-cleared');
          }
        }

        const enforcement = document.querySelector('ytd-enforcement-message-view-model');
        if (enforcement) {
          const dialog = enforcement.closest('tp-yt-paper-dialog');
          if (dialog) dialog.remove();
          else enforcement.remove();
          const playBtn = player.querySelector('.ytp-play-button');
          if (video && video.paused && playBtn && typeof playBtn.click === 'function') {
            playBtn.click();
          }
          reportSkip('shield:yt-enforcement-dismiss');
        }
      } catch (err) {
        debugLog('Player sweep error', err && err.message);
      }
    };

    const scheduleSweep = () => {
      if (sweepTimer) return;
      sweepTimer = setTimeout(sweep, 100);
    };

    const ensureMountObserver = () => {
      if (attachedPlayer && attachedPlayer.isConnected) return;
      if (mountObserver || typeof MutationObserver === 'undefined') return;
      const target = document.documentElement || document.body;
      if (!target) return;
      mountObserver = new MutationObserver(() => {
        if (!attachedPlayer || !attachedPlayer.isConnected) scheduleSweep();
      });
      mountObserver.observe(target, { subtree: true, childList: true });
    };

    const start = () => {
      sweep();
      ensureMountObserver();
      const onNavReset = (reason) => {
        restoreVideoState(attachedVideo, reason);
        ensureMountObserver();
      };
      document.addEventListener('yt-navigate-start', () => onNavReset('yt-navigate-start'), { passive: true });
      window.addEventListener('popstate', () => onNavReset('popstate'), { passive: true });
      document.addEventListener(
        'yt-navigate-finish',
        () => {
          ensureMountObserver();
          sweep();
        },
        { passive: true }
      );
    };

    if (document.documentElement) start();
    else document.addEventListener('DOMContentLoaded', start, { once: true });
  }
})();`;
}
