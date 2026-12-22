import { useSyncExternalStore } from 'react';
import { Icon } from './Icon';

/**
 * Putting the app on the home screen, where it opens full screen and its data
 * is safest.
 *
 * On iPhone and iPad this has to happen *first*. An app on the home screen does
 * not share what it has saved with the browser it was added from, so words,
 * favourites and calibration set up in Safari would not be there. Nothing in
 * the browser says so, so this does.
 */

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

let offered: InstallPrompt | null = null;
const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());

if (typeof window !== 'undefined') {
  // Android and desktop browsers offer to install at a moment of their own. Keep the offer for when it is asked for.
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    offered = event as InstallPrompt;
    changed();
  });
  window.addEventListener('appinstalled', () => {
    offered = null;
    changed();
  });
}

export function isAppleTouch(nav: Pick<Navigator, 'userAgent' | 'platform' | 'maxTouchPoints'> = navigator): boolean {
  // An iPad says it is a Mac, but no Mac has a touch screen.
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

export function isInstalled(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

type Offer = 'apple' | 'prompt' | 'none';

function currentOffer(): Offer {
  if (isInstalled()) return 'none';
  if (isAppleTouch()) return 'apple';
  return offered ? 'prompt' : 'none';
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** How to put the app on the home screen, where that is possible and not already done. */
export function InstallCard({ settled = false }: { /** Things have already been set up here, so they need to be moved. */ settled?: boolean }) {
  const offer = useSyncExternalStore(subscribe, currentOffer, () => 'none' as const);
  if (offer === 'none') return null;
  if (offer === 'prompt') {
    return (
      <button
        type="button"
        className="btn"
        data-access="install"
        onClick={() => {
          void offered?.prompt().catch(() => undefined);
          offered = null;
          changed();
        }}
      >
        <Icon name="download" />
        Install on this device
      </button>
    );
  }
  return (
    <div className="note install" data-testid="install-apple">
      <strong>{settled ? 'Moving to the Home Screen' : 'On iPhone and iPad, add it to the Home Screen first.'}</strong>
      <ol>
        {settled ? <li>Save a backup below. Choose “Save to Files”.</li> : null}
        <li>
          Tap the browser’s Share button <Icon name="share" title="a square with an arrow pointing up" />. It may be behind the “…” button.
        </li>
        <li>Choose “Add to Home Screen”.</li>
        <li>{settled ? 'Open the app from the Home Screen, come back to this page there, and restore the backup.' : 'Open the app from the Home Screen and set it up there.'}</li>
      </ol>
      <p>Words, favourites and settings made in the browser stay in the browser. They do not move across by themselves.</p>
    </div>
  );
}
