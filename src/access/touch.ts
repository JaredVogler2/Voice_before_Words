import { collectTargets, type DomTarget } from './targets';
import type { Point } from './oneEuro';

/**
 * Choosing by touch, for hands that do not tap neatly.
 *
 * A browser only counts a touch as a tap when one finger lands and lifts in
 * almost the same spot. A press that slides a few millimetres, a tap made while
 * the side of the hand rests on the glass, or a long press on a picture is
 * thrown away, and a finger that bounces counts twice. On the board this file
 * decides instead:
 *
 *  - nothing is chosen until the finger lifts, so sliding off is a way out;
 *  - a press may slide as far as it likes inside the tile it landed on;
 *  - each finger is followed on its own, so a resting hand does not get in the way;
 *  - a second touch in the same place straight after a choice is a bounce;
 *  - a press can be required to last a moment, so a brush does not count.
 */

export interface TouchSettings {
  /** How long a press must last to count. 0 means any touch does. */
  holdMs: number;
  /**
   * A touch this soon after a choice, in the same place, is ignored. 0 turns it off.
   * Half as long for what is often meant twice (see `quick`).
   */
  repeatMs: number;
  /** What a press that slides to another tile chooses. */
  slide: TouchSlide;
}

export type TouchSlide =
  /** Nothing: it has to lift where it landed. */
  | 'same'
  /** The tile it landed on. */
  | 'first'
  /** The tile it lifts from. */
  | 'last';

export const DEFAULT_TOUCH: TouchSettings = { holdMs: 0, repeatMs: 200, slide: 'same' };

export interface TouchArea {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /**
   * Often chosen twice in a row on purpose: a letter ("hello"), or delete. The
   * same word twice within a fifth of a second is nearly always a slip; the
   * same letter is not.
   */
  quick?: boolean;
}

interface Press {
  /** What the finger landed on. */
  start: string | null;
  /** What is under it now. */
  over: string | null;
  at: number;
  /** A bounce, or a hand that was resting while another finger chose. */
  ignored: boolean;
}

/** A touch in the narrow gap between tiles counts for the nearer one. */
const GAP_PX = 6;
/** How far past the edge of its tile a press may lift and still count for it. */
const OVERSHOOT_PX = 20;
/** A second touch within this distance of the last is in the same place. */
const SAME_PLACE_PX = 44;

function outside(area: TouchArea, point: Point): number {
  const dx = Math.max(area.x - point.x, 0, point.x - (area.x + area.width));
  const dy = Math.max(area.y - point.y, 0, point.y - (area.y + area.height));
  return Math.hypot(dx, dy);
}

function under(areas: TouchArea[], point: Point): string | null {
  let best: string | null = null;
  let distance = GAP_PX + 0.01;
  for (const area of areas) {
    const away = outside(area, point);
    if (away < distance) {
      best = area.id;
      distance = away;
    }
  }
  return best;
}

/** The decisions, without the page: which finger is where, and what it has chosen. */
export class TouchChooser {
  private readonly presses = new Map<number, Press>();
  private last: { id: string | null; point: Point; at: number } | null = null;

  constructor(private settings: TouchSettings = DEFAULT_TOUCH) {}

  configure(settings: TouchSettings): void {
    this.settings = settings;
  }

  /** Is a touch here, now, only the finger bouncing after the last choice? */
  isBounce(point: Point, now: number, area?: TouchArea): boolean {
    const { last } = this;
    const id = area?.id ?? null;
    if (!last || now - last.at >= this.settings.repeatMs * (area?.quick ? 0.5 : 1)) return false;
    return (id !== null && id === last.id) || Math.hypot(point.x - last.point.x, point.y - last.point.y) <= SAME_PLACE_PX;
  }

  down(finger: number, point: Point, areas: TouchArea[], now: number): void {
    const id = under(areas, point);
    this.presses.set(finger, { start: id, over: id, at: now, ignored: this.isBounce(point, now, areas.find((area) => area.id === id)) });
  }

  move(finger: number, point: Point, areas: TouchArea[]): void {
    const press = this.presses.get(finger);
    if (press) press.over = this.result(press, point, areas);
  }

  /** The finger lifted. Returns what it chose, if anything. */
  up(finger: number, point: Point, areas: TouchArea[], now: number): string | null {
    const press = this.presses.get(finger);
    this.presses.delete(finger);
    if (!press) return null;
    if (press.ignored) {
      // A run of bounces is still one choice, however many there are.
      if (this.last && now - this.last.at < this.settings.repeatMs * 2) this.last.at = now;
      return null;
    }
    if (now - press.at < this.settings.holdMs) return null;
    const id = this.result(press, point, areas);
    if (id === null) return null;
    this.last = { id, point, at: now };
    // Whatever else is on the glass was resting there. It chooses nothing when it lifts.
    for (const other of this.presses.values()) other.ignored = true;
    return id;
  }

  cancel(finger: number): void {
    this.presses.delete(finger);
  }

  clear(): void {
    this.presses.clear();
  }

  /** What is being pressed right now and how far through its hold it is, for showing on screen. */
  pressing(now: number): Map<string, number> {
    const out = new Map<string, number>();
    for (const press of this.presses.values()) {
      if (press.ignored || press.over === null) continue;
      const progress = this.settings.holdMs > 0 ? Math.min(1, (now - press.at) / this.settings.holdMs) : 1;
      out.set(press.over, Math.max(out.get(press.over) ?? 0, progress));
    }
    return out;
  }

  private result(press: Press, point: Point, areas: TouchArea[]): string | null {
    if (this.settings.slide === 'last') return under(areas, point);
    const start = areas.find((area) => area.id === press.start);
    // What it landed on may have been replaced while it was held.
    if (!start) return null;
    if (this.settings.slide === 'first') return start.id;
    return outside(start, point) <= OVERSHOOT_PX && (under(areas, point) ?? start.id) === start.id ? start.id : null;
  }
}

/** The part of the page this looks after. Everywhere else scrolls and taps as usual. */
const AREA = '[data-touch-area]';
const isQuick = (id: string) => id.startsWith('letter:') || id === 'edit:back';
/** The browser's own click follows a touch by up to this long. */
const ECHO_MS = 900;

/** Look after touches on the board. Returns a function that stops. */
export function watchTouches(settings: TouchSettings): () => void {
  const chooser = new TouchChooser(settings);
  const tracked = new Set<number>();
  /** Touches elsewhere (a menu that has just opened) that are really the finger bouncing. */
  const bouncing = new Set<number>();
  /** The browser will also turn this touch into a click, which has already been dealt with. */
  let echo = -Infinity;
  let lit: HTMLElement[] = [];
  let frame: number | null = null;

  const pointOf = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });
  const isTouch = (event: PointerEvent) => event.pointerType === 'touch' || event.pointerType === 'pen';

  const unlight = (element: HTMLElement) => {
    element.removeAttribute('data-press');
    element.removeAttribute('data-hover');
    element.style.removeProperty('--dwell');
  };
  const show = (targets: DomTarget[] = collectTargets()) => {
    const pressing = chooser.pressing(performance.now());
    const next: HTMLElement[] = [];
    for (const target of targets) {
      const progress = pressing.get(target.id);
      if (progress === undefined) continue;
      next.push(target.element);
      target.element.setAttribute('data-press', 'true');
      if (settings.holdMs > 0) {
        // The same filling ring that resting a pointer shows.
        target.element.setAttribute('data-hover', 'true');
        target.element.style.setProperty('--dwell', progress.toFixed(3));
      }
    }
    for (const element of lit) if (!next.includes(element)) unlight(element);
    lit = next;
  };
  const animate = () => {
    frame = null;
    show();
    if (tracked.size > 0 && settings.holdMs > 0) frame = requestAnimationFrame(animate);
  };

  const onDown = (event: PointerEvent) => {
    echo = -Infinity;
    if (!isTouch(event)) return;
    const point = pointOf(event);
    const now = performance.now();
    if (!(event.target as Element | null)?.closest?.(AREA)) {
      if (chooser.isBounce(point, now)) bouncing.add(event.pointerId);
      return;
    }
    const targets = collectTargets();
    tracked.add(event.pointerId);
    chooser.down(event.pointerId, point, targets.map((target) => ({ ...target, quick: isQuick(target.id) })), now);
    show(targets);
    if (settings.holdMs > 0) frame ??= requestAnimationFrame(animate);
  };
  const onMove = (event: PointerEvent) => {
    if (!tracked.has(event.pointerId)) return;
    const targets = collectTargets();
    chooser.move(event.pointerId, pointOf(event), targets);
    show(targets);
  };
  const onUp = (event: PointerEvent) => {
    if (bouncing.delete(event.pointerId)) {
      echo = performance.now();
      return;
    }
    if (!tracked.delete(event.pointerId)) return;
    const now = performance.now();
    echo = now;
    const targets = collectTargets();
    const id = chooser.up(event.pointerId, pointOf(event), targets, now);
    show(targets);
    const chosen = id === null ? undefined : targets.find((target) => target.id === id);
    if (!chosen) return;
    chosen.element.click();
  };
  const onCancel = (event: PointerEvent) => {
    bouncing.delete(event.pointerId);
    if (!tracked.delete(event.pointerId)) return;
    chooser.cancel(event.pointerId);
    show();
  };
  const onClick = (event: MouseEvent) => {
    // Clicks made here, by a keyboard, by a mouse or by a screen reader all go through.
    if (!event.isTrusted || performance.now() - echo > ECHO_MS) return;
    echo = -Infinity;
    event.preventDefault();
    event.stopPropagation();
  };
  // A long press on a picture would otherwise open "Save image", and take the touch away.
  const onContextMenu = (event: Event) => {
    if (tracked.size > 0 && (event.target as Element | null)?.closest?.(AREA)) event.preventDefault();
  };

  document.addEventListener('pointerdown', onDown, { capture: true });
  document.addEventListener('pointermove', onMove, { capture: true });
  document.addEventListener('pointerup', onUp, { capture: true });
  document.addEventListener('pointercancel', onCancel, { capture: true });
  document.addEventListener('click', onClick, { capture: true });
  document.addEventListener('contextmenu', onContextMenu, { capture: true });
  return () => {
    document.removeEventListener('pointerdown', onDown, { capture: true });
    document.removeEventListener('pointermove', onMove, { capture: true });
    document.removeEventListener('pointerup', onUp, { capture: true });
    document.removeEventListener('pointercancel', onCancel, { capture: true });
    document.removeEventListener('click', onClick, { capture: true });
    document.removeEventListener('contextmenu', onContextMenu, { capture: true });
    if (frame !== null) cancelAnimationFrame(frame);
    chooser.clear();
    lit.forEach(unlight);
  };
}
