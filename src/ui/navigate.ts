/**
 * Moving between screens, in a way the Back button understands.
 *
 * The screen is the part of the address after "#". Each entry in the browser's
 * history remembers which of the app's screens lie under it, so going "up"
 * (from a settings page to the board, say) steps back to the board that is
 * already there instead of stacking another one on top. Without that, Android's
 * Back button on the board would reopen whatever settings page was used last.
 */

const listeners = new Set<() => void>();

/** A step back is reported by the browser a moment later; anything asked for meanwhile waits here. */
let waiting: { target: string; next: string | null; timer: ReturnType<typeof setTimeout> } | null = null;

export function currentPath(): string {
  return window.location.hash.replace(/^#/, '') || '/';
}

function notify(): void {
  for (const listener of listeners) listener();
}

function arrived(): void {
  const next = waiting?.next ?? null;
  if (waiting) clearTimeout(waiting.timer);
  waiting = null;
  if (next !== null) go(next);
  notify();
}

export function subscribeToPath(callback: () => void): () => void {
  if (listeners.size === 0) {
    window.addEventListener('popstate', arrived);
    window.addEventListener('hashchange', notify);
  }
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
    if (listeners.size === 0) {
      window.removeEventListener('popstate', arrived);
      window.removeEventListener('hashchange', notify);
    }
  };
}

/** The app's screens under the current one, oldest first. */
function screensUnder(): string[] {
  const trail = (window.history.state as { trail?: unknown } | null)?.trail;
  return Array.isArray(trail) ? trail.filter((item): item is string => typeof item === 'string') : [];
}

export type Move = { kind: 'none' } | { kind: 'back'; steps: number } | { kind: 'replace'; trail: string[] } | { kind: 'push'; trail: string[] };

/** How to get from one screen to another, given the screens under this one. */
export function planMove(from: string, to: string, under: string[]): Move {
  if (from === to) return { kind: 'none' };
  const at = under.lastIndexOf(to);
  if (at >= 0) return { kind: 'back', steps: under.length - at };
  // Going up to a screen that was never opened (the app was started on a settings page), or in or out of the
  // welcome screens: take this one's place, so Back does not return to it.
  const up = to === '/' || from.startsWith(`${to}/`);
  if (up || from === '/welcome' || to === '/welcome') return { kind: 'replace', trail: under };
  return { kind: 'push', trail: [...under, from] };
}

export function go(path: string): void {
  if (waiting) {
    waiting.next = path === waiting.target ? null : path;
    return;
  }
  const move = planMove(currentPath(), path, screensUnder());
  if (move.kind === 'none') return;
  if (move.kind === 'back') {
    const timer = setTimeout(() => {
      // The browser never said it went back. Go there anyway.
      if (currentPath() !== path) window.history.replaceState({ trail: [] }, '', `#${path}`);
      arrived();
    }, 800);
    waiting = { target: path, next: null, timer };
    window.history.go(-move.steps);
    return;
  }
  if (move.kind === 'replace') window.history.replaceState({ trail: move.trail }, '', `#${path}`);
  else window.history.pushState({ trail: move.trail }, '', `#${path}`);
  notify();
}
