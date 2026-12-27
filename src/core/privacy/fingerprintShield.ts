/**
 * Hardened Anti-Fingerprinting Protection Script.
 * Runs in the web page's MAIN world at document start before site scripts execute.
 * Uses a per-origin deterministic noise offset so repeated reads on the same site
 * remain stable (avoiding broken web apps) while preventing cross-site tracking hashes.
 */
export function buildFingerprintShieldScript(enabled: boolean): string {
  if (!enabled) return '';

  return `(() => {
  if (window.__KINESIS_FP_SHIELD__) return;
  window.__KINESIS_FP_SHIELD__ = true;

  const notify = (api) => {
    try {
      window.postMessage({ __kinesis_shield__: 'fingerprint', api, host: location.hostname || 'unknown' }, '*');
    } catch {}
  };

  // Deterministic lightweight hash derived from session salt + origin
  const originStr = String(location.origin || 'kinesis');
  let seed = 2166136261;
  for (let i = 0; i < originStr.length; i++) {
    seed ^= originStr.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  const noiseDelta = (seed & 1) === 0 ? 1 : -1;
  const noiseOffset = ((Math.abs(seed) % 97) + 3);

  const safeDefine = (obj, prop, descriptor) => {
    try {
      Object.defineProperty(obj, prop, { configurable: true, ...descriptor });
    } catch {}
  };

  // 1. Canvas 2D readback protection
  if (typeof HTMLCanvasElement !== 'undefined') {
    const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    const origToBlob = HTMLCanvasElement.prototype.toBlob;

    const perturbCanvas = (canvas) => {
      try {
        if (!canvas || canvas.width === 0 || canvas.height === 0) return;
        // Skip very small tracking pixels handled by network filter; perturb fingerprint canvases
        const ctx = canvas.getContext && canvas.getContext('2d');
        if (!ctx) return;
        const w = Math.min(canvas.width, 64);
        const h = Math.min(canvas.height, 64);
        const img = origGetImageData.call(ctx, 0, 0, w, h);
        const data = img.data;
        if (data.length >= 4) {
          const idx = ((noiseOffset * 4) % Math.max(4, data.length - 4)) & ~3;
          data[idx] = Math.max(0, Math.min(255, data[idx] + noiseDelta));
          ctx.putImageData(img, 0, 0);
        }
      } catch {}
    };

    CanvasRenderingContext2D.prototype.getImageData = function (...args) {
      const img = origGetImageData.apply(this, args);
      try {
        if (img && img.data && img.data.length >= 16) {
          const idx = ((noiseOffset * 4) % (img.data.length - 4)) & ~3;
          img.data[idx] = Math.max(0, Math.min(255, img.data[idx] + noiseDelta));
          notify('canvas.getImageData');
        }
      } catch {}
      return img;
    };

    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      try {
        if (this.width >= 8 && this.height >= 8) {
          notify('canvas.toDataURL');
          const clone = document.createElement('canvas');
          clone.width = this.width;
          clone.height = this.height;
          const cctx = clone.getContext('2d');
          if (cctx) {
            cctx.drawImage(this, 0, 0);
            perturbCanvas(clone);
            return origToDataURL.apply(clone, args);
          }
        }
      } catch {}
      return origToDataURL.apply(this, args);
    };

    if (origToBlob) {
      HTMLCanvasElement.prototype.toBlob = function (callback, ...rest) {
        try {
          if (this.width >= 8 && this.height >= 8) {
            notify('canvas.toBlob');
            const clone = document.createElement('canvas');
            clone.width = this.width;
            clone.height = this.height;
            const cctx = clone.getContext('2d');
            if (cctx) {
              cctx.drawImage(this, 0, 0);
              perturbCanvas(clone);
              return origToBlob.apply(clone, [callback, ...rest]);
            }
          }
        } catch {}
        return origToBlob.apply(this, [callback, ...rest]);
      };
    }
  }

  if (typeof OffscreenCanvas !== 'undefined' && OffscreenCanvas.prototype.convertToBlob) {
    const origConvertToBlob = OffscreenCanvas.prototype.convertToBlob;
    OffscreenCanvas.prototype.convertToBlob = function (...args) {
      try {
        if (this.width >= 8 && this.height >= 8) {
          notify('canvas.offscreenConvertToBlob');
          const ctx = this.getContext && this.getContext('2d');
          if (ctx && typeof ctx.getImageData === 'function') {
            const w = Math.min(this.width, 32);
            const h = Math.min(this.height, 32);
            const img = ctx.getImageData(0, 0, w, h);
            if (img && img.data && img.data.length >= 4) {
              const idx = ((noiseOffset * 4) % Math.max(4, img.data.length - 4)) & ~3;
              img.data[idx] = Math.max(0, Math.min(255, img.data[idx] + noiseDelta));
              ctx.putImageData(img, 0, 0);
            }
          }
        }
      } catch {}
      return origConvertToBlob.apply(this, args);
    };
  }

  // 2. WebGL vendor/renderer normalization (common platform values — never self-identifying brand strings) & readPixels jitter
  const isMac = /Mac/i.test(navigator.userAgent || '');
  const maskedVendor = isMac ? 'Google Inc. (Apple)' : 'Google Inc. (Intel)';
  const maskedRenderer = isMac
    ? 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)'
    : 'ANGLE (Intel, Intel(R) UHD Graphics 630, OpenGL 4.1)';

  const patchWebGL = (proto) => {
    if (!proto) return;
    if (proto.getParameter) {
      const origGetParam = proto.getParameter;
      proto.getParameter = function (param) {
        // UNMASKED_VENDOR_WEBGL (0x9245) / UNMASKED_RENDERER_WEBGL (0x9246)
        if (param === 0x9245) {
          notify('webgl.UNMASKED_VENDOR');
          return maskedVendor;
        }
        if (param === 0x9246) {
          notify('webgl.UNMASKED_RENDERER');
          return maskedRenderer;
        }
        // Standard VENDOR (0x1F00) / RENDERER (0x1F01)
        if (param === 0x1f00) {
          return 'WebKit';
        }
        if (param === 0x1f01) {
          return 'WebKit WebGL';
        }
        return origGetParam.apply(this, arguments);
      };
    }
    if (proto.readPixels) {
      const origReadPixels = proto.readPixels;
      proto.readPixels = function (x, y, width, height, format, type, pixels, ...rest) {
        const res = origReadPixels.apply(this, [x, y, width, height, format, type, pixels, ...rest]);
        try {
          if (pixels && typeof pixels.length === 'number' && pixels.length >= 4) {
            const idx = ((noiseOffset * 4) % Math.max(4, pixels.length - 4)) & ~3;
            pixels[idx] = Math.max(0, Math.min(255, Number(pixels[idx]) + noiseDelta));
            notify('webgl.readPixels');
          }
        } catch {}
        return res;
      };
    }
  };
  if (typeof WebGLRenderingContext !== 'undefined') patchWebGL(WebGLRenderingContext.prototype);
  if (typeof WebGL2RenderingContext !== 'undefined') patchWebGL(WebGL2RenderingContext.prototype);

  // 3. AudioContext & AnalyserNode deterministic micro-noise/jitter
  if (typeof AudioBuffer !== 'undefined') {
    if (AudioBuffer.prototype.getChannelData) {
      const origGetChannelData = AudioBuffer.prototype.getChannelData;
      AudioBuffer.prototype.getChannelData = function (channel) {
        const buf = origGetChannelData.call(this, channel);
        try {
          if (buf && buf.length > 0) {
            const idx = noiseOffset % buf.length;
            buf[idx] += noiseDelta * 1e-7;
            notify('audio.getChannelData');
          }
        } catch {}
        return buf;
      };
    }
    if (AudioBuffer.prototype.copyFromChannel) {
      const origCopyFromChannel = AudioBuffer.prototype.copyFromChannel;
      AudioBuffer.prototype.copyFromChannel = function (dest, channelNumber, startInChannel) {
        const res = origCopyFromChannel.call(this, dest, channelNumber, startInChannel);
        try {
          if (dest && dest.length > 0) {
            const idx = noiseOffset % dest.length;
            dest[idx] += noiseDelta * 1e-7;
            notify('audio.copyFromChannel');
          }
        } catch {}
        return res;
      };
    }
  }
  if (typeof AnalyserNode !== 'undefined') {
    if (AnalyserNode.prototype.getFloatFrequencyData) {
      const origFreq = AnalyserNode.prototype.getFloatFrequencyData;
      AnalyserNode.prototype.getFloatFrequencyData = function (array) {
        origFreq.call(this, array);
        try {
          if (array && array.length > 0) {
            const idx = noiseOffset % array.length;
            array[idx] += noiseDelta * 1e-4;
            notify('audio.getFloatFrequencyData');
          }
        } catch {}
      };
    }
    if (AnalyserNode.prototype.getByteFrequencyData) {
      const origByteFreq = AnalyserNode.prototype.getByteFrequencyData;
      AnalyserNode.prototype.getByteFrequencyData = function (array) {
        origByteFreq.call(this, array);
        try {
          if (array && array.length > 0) {
            const idx = noiseOffset % array.length;
            array[idx] = Math.max(0, Math.min(255, array[idx] + noiseDelta));
            notify('audio.getByteFrequencyData');
          }
        } catch {}
      };
    }
  }

  // 4. Navigator entropy normalization, Client Hints alignment, webdriver mask & DNT/GPC
  const uaMajorMatch = String(navigator.userAgent || '').match(/Chrome\\/(\\d+)/);
  const uaMajor = uaMajorMatch ? uaMajorMatch[1] : '134';
  const chPlatform = isMac ? 'macOS' : (/Win/i.test(navigator.userAgent || '') ? 'Windows' : 'Linux');
  const chBrands = [
    { brand: 'Chromium', version: uaMajor },
    { brand: 'Not-A.Brand', version: '24' },
    { brand: 'Google Chrome', version: uaMajor },
  ];

  safeDefine(navigator, 'doNotTrack', { get: () => '1' });
  safeDefine(navigator, 'globalPrivacyControl', { get: () => true });
  safeDefine(navigator, 'webdriver', { get: () => false });
  safeDefine(navigator, 'hardwareConcurrency', { get: () => 8 });
  if ('deviceMemory' in navigator) {
    safeDefine(navigator, 'deviceMemory', { get: () => 8 });
  }
  safeDefine(navigator, 'language', { get: () => 'en-US' });
  safeDefine(navigator, 'languages', { get: () => ['en-US', 'en'] });
  if ('userAgentData' in navigator) {
    const normalizedUaData = {
      brands: chBrands,
      mobile: false,
      platform: chPlatform,
      getHighEntropyValues: (hints) => {
        const out = { brands: chBrands, mobile: false, platform: chPlatform };
        if (Array.isArray(hints)) {
          if (hints.includes('architecture')) out.architecture = '';
          if (hints.includes('bitness')) out.bitness = '64';
          if (hints.includes('model')) out.model = '';
          if (hints.includes('platformVersion')) out.platformVersion = '';
          if (hints.includes('uaFullVersion')) out.uaFullVersion = uaMajor + '.0.0.0';
          if (hints.includes('fullVersionList')) {
            out.fullVersionList = chBrands.map((b) => ({ brand: b.brand, version: b.version + '.0.0.0' }));
          }
          if (hints.includes('wow64')) out.wow64 = false;
        }
        return Promise.resolve(out);
      },
      toJSON: () => ({ brands: chBrands, mobile: false, platform: chPlatform }),
    };
    safeDefine(navigator, 'userAgentData', { get: () => normalizedUaData });
  }
  if (typeof navigator.getBattery === 'function') {
    const normalizedBattery = {
      charging: true,
      chargingTime: 0,
      dischargingTime: Infinity,
      level: 1,
      onchargingchange: null,
      onchargingtimechange: null,
      ondischargingtimechange: null,
      onlevelchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
    };
    safeDefine(navigator, 'getBattery', {
      value: () => Promise.resolve(normalizedBattery),
    });
  }
})();`;
}
