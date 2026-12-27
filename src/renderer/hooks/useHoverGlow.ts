import { useCallback, useEffect, useRef } from 'react';

/**
 * Zero-re-render pointer-tracked hover glow helper.
 * Updates `--k-gx` / `--k-gy` directly on the target element inside a
 * requestAnimationFrame callback so 120Hz/HiDPI displays stay silky smooth.
 */
export function useHoverGlow<T extends HTMLElement>() {
  const rafRef = useRef<number>(0);

  useEffect(() => {
    return () => {
      if (rafRef.current) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
    };
  }, []);

  const onPointerMove = useCallback((e: React.PointerEvent<T>) => {
    const el = e.currentTarget;
    const { clientX, clientY } = e;
    if (rafRef.current) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0;
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--k-gx', `${clientX - rect.left}px`);
      el.style.setProperty('--k-gy', `${clientY - rect.top}px`);
    });
  }, []);

  return { onPointerMove };
}
