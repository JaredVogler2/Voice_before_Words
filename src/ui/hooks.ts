import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { access, type AccessStatus } from '../access/controller';
import { currentPath, go, subscribeToPath } from './navigate';

export { go };

export function useRoute(): string {
  return useSyncExternalStore(subscribeToPath, currentPath, () => '/');
}

/**
 * Close something when the device asks for it to be closed: Android's Back
 * button or gesture, or Escape on a keyboard. Without this, Back would leave
 * the screen behind the menu instead of closing the menu.
 */
export function useCloseRequest(onClose: () => void): void {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    const Watcher = (window as unknown as { CloseWatcher?: new () => { onclose: (() => void) | null; destroy(): void } }).CloseWatcher;
    if (Watcher) {
      try {
        const watcher = new Watcher();
        watcher.onclose = () => latest.current();
        return () => watcher.destroy();
      } catch {
        // fall through to the keyboard only
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

/** The size of an element, kept up to date. */
export function useElementSize<T extends HTMLElement>(): [(node: T | null) => void, { width: number; height: number }] {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((node: T | null) => {
    observer.current?.disconnect();
    if (!node) return;
    const update = () => {
      const rect = node.getBoundingClientRect();
      setSize((previous) => (Math.abs(previous.width - rect.width) < 0.5 && Math.abs(previous.height - rect.height) < 0.5 ? previous : { width: rect.width, height: rect.height }));
    };
    update();
    observer.current = new ResizeObserver(update);
    observer.current.observe(node);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [ref, size];
}

function subscribeToResize(callback: () => void): () => void {
  window.addEventListener('resize', callback);
  window.addEventListener('orientationchange', callback);
  return () => {
    window.removeEventListener('resize', callback);
    window.removeEventListener('orientationchange', callback);
  };
}

let lastViewport = { width: 0, height: 0 };
function viewportSnapshot(): { width: number; height: number } {
  if (lastViewport.width !== window.innerWidth || lastViewport.height !== window.innerHeight) {
    lastViewport = { width: window.innerWidth, height: window.innerHeight };
  }
  return lastViewport;
}

export function useViewport(): { width: number; height: number } {
  return useSyncExternalStore(subscribeToResize, viewportSnapshot, () => ({ width: 390, height: 780 }));
}

export function useAccessStatus(): AccessStatus {
  const [status, setStatus] = useState<AccessStatus>(() => access.status());
  useEffect(() => access.subscribe(setStatus), []);
  return status;
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (callback: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener('change', callback);
      return () => media.removeEventListener('change', callback);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}
