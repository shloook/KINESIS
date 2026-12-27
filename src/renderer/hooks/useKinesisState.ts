import { useEffect, useState } from 'react';
import type { BrowserSnapshot } from '@shared/types';
import type { ShortcutAction } from '@shared/ipc';
import { kinesisService } from '@renderer/services/kinesisService';

export interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

export function useKinesisState(onShortcut: (action: ShortcutAction) => void) {
  const [snapshot, setSnapshot] = useState<BrowserSnapshot | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    let mounted = true;

    void kinesisService.getSnapshot().then((initial) => {
      if (mounted) setSnapshot(initial);
    });

    const offPatch = kinesisService.events.onStatePatch((patch) => {
      setSnapshot((prev) => (prev ? { ...prev, ...patch } : prev));
    });

    const offToast = kinesisService.events.onToast((toast) => {
      setToasts((prev) => [...prev.slice(-3), toast]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== toast.id));
      }, 3200);
    });

    return () => {
      mounted = false;
      offPatch();
      offToast();
    };
  }, []);

  useEffect(() => {
    return kinesisService.events.onShortcut(onShortcut);
  }, [onShortcut]);

  return {
    snapshot,
    toasts,
    dismissToast: (id: string) => setToasts((p) => p.filter((t) => t.id !== id)),
  };
}
