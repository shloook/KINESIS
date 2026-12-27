import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const WALLPAPER_SCHEME = 'kinesis-media';
export const WALLPAPER_MAX_BYTES = 50 * 1024 * 1024; // 50 MB

export const SUPPORTED_WALLPAPER_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'bmp',
  'avif',
  'svg',
  'heic',
  'heif',
  'tiff',
  'tif',
] as const;

const NEEDS_MAC_CONVERSION = new Set(['heic', 'heif', 'tiff', 'tif']);
const SUPPORTED_SET = new Set<string>(SUPPORTED_WALLPAPER_EXTENSIONS);

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};

export interface SavedWallpaperResult {
  url: string;
  filename: string;
  converted: boolean;
  mime: string;
}

/**
 * Local disk-backed wallpaper store.
 * Avoids Chromium's ~5 MB localStorage quota and multi-MB base64 strings inside JSON state.
 * Files are served exclusively through the privileged `kinesis-media://wallpaper/<file>` protocol.
 */
export class WallpaperStore {
  readonly dir: string;

  constructor(userDataDir: string) {
    this.dir = path.join(userDataDir, 'wallpapers');
    fs.mkdirSync(this.dir, { recursive: true });
  }

  private toMediaUrl(filename: string): string {
    return `${WALLPAPER_SCHEME}://wallpaper/${encodeURIComponent(filename)}`;
  }

  private removeOldWallpapers(keepFilename: string): void {
    try {
      for (const entry of fs.readdirSync(this.dir)) {
        if (entry === keepFilename) continue;
        if (!entry.startsWith('wp-')) continue;
        try {
          fs.unlinkSync(path.join(this.dir, entry));
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
  }

  private convertWithMacSips(srcPath: string, destJpegPath: string): void {
    execFileSync(
      '/usr/bin/sips',
      ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', '-Z', '2560', srcPath, '--out', destJpegPath],
      { stdio: 'ignore' }
    );
  }

  importFromPath(sourcePath: string): SavedWallpaperResult {
    const resolved = path.resolve(sourcePath);
    if (!fs.existsSync(resolved)) {
      throw new Error('Selected wallpaper file does not exist.');
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      throw new Error('Selected path is not a file.');
    }
    if (stat.size <= 0) {
      throw new Error('Selected image file is empty.');
    }
    if (stat.size > WALLPAPER_MAX_BYTES) {
      throw new Error('Wallpaper image must be 50 MB or smaller.');
    }

    const rawExt = path.extname(resolved).toLowerCase().replace(/^\./, '');
    if (!SUPPORTED_SET.has(rawExt)) {
      throw new Error(`Unsupported image format ".${rawExt || 'unknown'}".`);
    }

    const id = `${Date.now()}-${crypto.randomUUID().slice(0, 6)}`;
    let targetExt = rawExt;
    let converted = false;

    if (NEEDS_MAC_CONVERSION.has(rawExt)) {
      if (process.platform !== 'darwin') {
        throw new Error(`Format ".${rawExt}" requires conversion. Use PNG, JPG, or WEBP.`);
      }
      targetExt = 'jpg';
      const filename = `wp-${id}.${targetExt}`;
      const destPath = path.join(this.dir, filename);
      this.convertWithMacSips(resolved, destPath);
      converted = true;
      this.removeOldWallpapers(filename);
      return {
        url: this.toMediaUrl(filename),
        filename,
        converted,
        mime: 'image/jpeg',
      };
    }

    const filename = `wp-${id}.${targetExt}`;
    const destPath = path.join(this.dir, filename);
    fs.copyFileSync(resolved, destPath);
    this.removeOldWallpapers(filename);
    return {
      url: this.toMediaUrl(filename),
      filename,
      converted,
      mime: MIME_BY_EXT[targetExt] ?? 'application/octet-stream',
    };
  }

  importFromBytes(originalName: string, bytes: Uint8Array): SavedWallpaperResult {
    if (!bytes || bytes.byteLength === 0) {
      throw new Error('Uploaded image file is empty.');
    }
    if (bytes.byteLength > WALLPAPER_MAX_BYTES) {
      throw new Error('Wallpaper image must be 50 MB or smaller.');
    }

    const rawExt = path.extname(originalName).toLowerCase().replace(/^\./, '');
    const ext = SUPPORTED_SET.has(rawExt) ? rawExt : 'png';
    const tmpPath = path.join(this.dir, `tmp-${crypto.randomUUID().slice(0, 8)}.${ext}`);
    fs.writeFileSync(tmpPath, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    try {
      return this.importFromPath(tmpPath);
    } finally {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
    }
  }

  migrateDataUrlIfNeeded(dataUrl: string): SavedWallpaperResult | null {
    const match = dataUrl.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/is);
    if (!match) return null;
    const rawSubtype = match[1].toLowerCase();
    const ext = rawSubtype === 'jpeg' ? 'jpg' : rawSubtype === 'svg+xml' ? 'svg' : rawSubtype;
    const safeExt = SUPPORTED_SET.has(ext) ? ext : 'png';
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length === 0) return null;
    return this.importFromBytes(`migrated.${safeExt}`, new Uint8Array(buf));
  }

  resolveFilePath(requestUrl: string): { filePath: string; mime: string } | null {
    try {
      const parsed = new URL(requestUrl);
      if (parsed.protocol !== `${WALLPAPER_SCHEME}:` || parsed.hostname !== 'wallpaper') {
        return null;
      }
      const filename = path.basename(decodeURIComponent(parsed.pathname));
      if (!filename || filename === '.' || filename === '..') return null;
      const candidate = path.resolve(this.dir, filename);
      if (!candidate.startsWith(this.dir + path.sep)) return null;
      if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) return null;
      const ext = path.extname(candidate).toLowerCase().replace(/^\./, '');
      return {
        filePath: candidate,
        mime: MIME_BY_EXT[ext] ?? 'application/octet-stream',
      };
    } catch {
      return null;
    }
  }

  clear(): void {
    this.removeOldWallpapers('');
  }
}
