import { useCallback, useEffect, useState } from 'react';
import type { WallpaperSettings } from '@shared/types';
import { kinesisService } from '@renderer/services/kinesisService';

const WALLPAPER_STORAGE_KEY = 'kinesis:wallpaper';
const MAX_IMAGE_BYTES = 50 * 1024 * 1024; // 50 MB (disk-backed via kinesis-media://)

function readLocalWallpaper(): Partial<WallpaperSettings> | null {
  try {
    const raw = window.localStorage.getItem(WALLPAPER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WallpaperSettings>;
    // Ignore stale bloated base64 entries now that wallpapers live on disk.
    if (parsed.customImageDataUrl && !parsed.customImageUrl) {
      delete parsed.customImageDataUrl;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeLocalWallpaper(wp: WallpaperSettings): void {
  try {
    const { customImageDataUrl: _omit, ...meta } = wp;
    window.localStorage.setItem(WALLPAPER_STORAGE_KEY, JSON.stringify(meta));
  } catch {
    // ignore storage errors
  }
}

/**
 * Centralized full-bleed wallpaper state backed by main-process disk storage
 * (`kinesis-media://wallpaper/<file>`) — no localStorage quota failures, supports
 * up to 50 MB images and automatic macOS HEIC/TIFF conversion.
 */
export function useWallpaper(serverWallpaper: WallpaperSettings | undefined) {
  const [wallpaper, setWallpaperState] = useState<WallpaperSettings>(() => {
    const local = readLocalWallpaper();
    return {
      enabled: serverWallpaper?.enabled ?? local?.enabled ?? false,
      mode: serverWallpaper?.mode ?? local?.mode ?? 'none',
      presetId: serverWallpaper?.presetId ?? local?.presetId ?? 'oled-fog',
      customImageUrl: serverWallpaper?.customImageUrl ?? local?.customImageUrl,
      customImageDataUrl: serverWallpaper?.customImageDataUrl,
      blurPx: serverWallpaper?.blurPx ?? local?.blurPx ?? 0,
      dimOpacity: serverWallpaper?.dimOpacity ?? local?.dimOpacity ?? 0.2,
    };
  });

  // Always keep renderer synchronized with authoritative core StorageEngine wallpaper state
  // (e.g. after native picker save, drag-drop byte upload, or startup data-URL migration).
  useEffect(() => {
    if (!serverWallpaper) return;
    setWallpaperState(serverWallpaper);
    writeLocalWallpaper(serverWallpaper);
  }, [serverWallpaper]);

  const update = useCallback((patch: Partial<WallpaperSettings>) => {
    setWallpaperState((prev) => {
      const next: WallpaperSettings = { ...prev, ...patch };
      if (next.enabled && next.mode === 'none') {
        next.mode = next.customImageUrl || next.customImageDataUrl ? 'image' : 'gradient';
        if (next.mode === 'gradient' && (!next.presetId || next.presetId === 'pure-black')) {
          next.presetId = 'oled-fog';
        }
      }
      writeLocalWallpaper(next);
      void kinesisService.settings.update({ wallpaper: next });
      return next;
    });
  }, []);

  const pickNativeImage = useCallback(
    async (): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> => {
      try {
        const res = await kinesisService.wallpaper.pickImage();
        if (res.cancelled) return { ok: false, cancelled: true };
        if (!res.ok || !res.url) {
          return { ok: false, error: res.error ?? 'Could not load selected wallpaper image.' };
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Failed to open image picker.' };
      }
    },
    []
  );

  const uploadFile = useCallback(async (file: File): Promise<{ ok: boolean; error?: string }> => {
    if (file.size <= 0) {
      return { ok: false, error: 'Selected image file is empty.' };
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return { ok: false, error: 'Wallpaper image must be 50 MB or smaller.' };
    }
    try {
      const buf = await file.arrayBuffer();
      const res = await kinesisService.wallpaper.saveBytes(file.name, new Uint8Array(buf));
      if (!res.ok || !res.url) {
        return { ok: false, error: res.error ?? 'Failed to save uploaded wallpaper.' };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Failed to read image file.' };
    }
  }, []);

  const clearCustomImage = useCallback(() => {
    void kinesisService.wallpaper.clear();
  }, []);

  const imageSrc = wallpaper.customImageUrl ?? wallpaper.customImageDataUrl;

  return {
    wallpaper,
    imageSrc,
    update,
    pickNativeImage,
    uploadFile,
    clearCustomImage,
  };
}
