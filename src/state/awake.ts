/**
 * Keeping the screen on while someone is talking by touch. A phone that locks
 * between two words has taken the person's voice away, and unlocking it may be
 * the hardest thing they are asked to do all day.
 *
 * Hands-free methods keep the screen on by themselves (see access/controller.ts).
 */

export type AwakeMode =
  /** On while the board is in use, and for a while after. Kind to the battery. */
  | 'use'
  /** On for as long as the board is showing: for a device on a stand or a wheelchair. */
  | 'always'
  /** Leave it to the device. */
  | 'off';

/** How long after the last touch the screen is still kept on. */
export const AWAKE_AFTER_USE_MS = 10 * 60 * 1000;

interface Lock {
  release(): Promise<void>;
  addEventListener?(type: 'release', listener: () => void): void;
}

export interface LockSource {
  request(type: 'screen'): Promise<Lock>;
}

/** Start keeping the screen on. Returns a function that stops. */
export function keepScreenOn(mode: AwakeMode, source: LockSource | undefined = (navigator as Navigator & { wakeLock?: LockSource }).wakeLock): () => void {
  if (mode === 'off' || !source) return () => {};
  let lock: Lock | null = null;
  let asking = false;
  let stopped = false;
  let lastUse = Date.now();

  const release = () => {
    const held = lock;
    lock = null;
    void held?.release().catch(() => undefined);
  };
  const hold = async () => {
    if (lock || asking || stopped || document.hidden) return;
    asking = true;
    try {
      const got = await source.request('screen');
      if (stopped) {
        void got.release().catch(() => undefined);
        return;
      }
      lock = got;
      // The device may take it back (low battery, the app was put away). It is asked for again on the next touch.
      got.addEventListener?.('release', () => {
        if (lock === got) lock = null;
      });
    } catch {
      // Refused, or it wants a touch first. The next touch asks again.
    } finally {
      asking = false;
    }
  };
  const used = () => {
    lastUse = Date.now();
    void hold();
  };
  const seen = () => {
    if (document.hidden) lock = null;
    else used();
  };

  document.addEventListener('pointerup', used, { capture: true });
  document.addEventListener('keydown', used, { capture: true });
  document.addEventListener('visibilitychange', seen);
  const timer = setInterval(() => {
    if (mode === 'use' && Date.now() - lastUse > AWAKE_AFTER_USE_MS) release();
  }, 30_000);
  void hold();

  return () => {
    stopped = true;
    clearInterval(timer);
    document.removeEventListener('pointerup', used, { capture: true });
    document.removeEventListener('keydown', used, { capture: true });
    document.removeEventListener('visibilitychange', seen);
    release();
  };
}
