import type { StateStorage } from 'zustand/middleware';

/**
 * Where settings and phrases are saved: this browser, and nowhere else.
 *
 * Saving must never get in the way of talking. When storage is switched off
 * (a private window) or full (many added photos), the app carries on from
 * memory, and `useStorageHealth` lets the settings page say so.
 */

type Listener = (failing: boolean) => void;

const memory = new Map<string, string>();
const listeners = new Set<Listener>();
let failing = false;

function report(value: boolean): void {
  if (failing === value) return;
  failing = value;
  for (const listener of listeners) listener(value);
}

/** Whether the last attempt to save something did not work. */
export function savingFails(): boolean {
  return failing;
}

export function onSavingFails(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function safeStorage(): StateStorage {
  const store = browserStorage();
  return {
    getItem: (name) => {
      try {
        // What could not be saved is newer than what was saved before it.
        return memory.get(name) ?? store?.getItem(name) ?? null;
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      if (store) {
        try {
          store.setItem(name, value);
          memory.delete(name);
          report(false);
          return;
        } catch {
          report(true);
        }
      }
      memory.set(name, value);
    },
    removeItem: (name) => {
      memory.delete(name);
      try {
        store?.removeItem(name);
      } catch {
        // nothing more to do
      }
    },
  };
}
