/**
 * How the board is laid out: how many columns and rows, and where the message
 * and the sentences go.
 *
 * People find words by where they are, so the number of columns and rows is
 * worked out only from things that stay put (the screen and the settings) and
 * never from what happens to be showing. A long sentence or a note may squeeze
 * the tiles by a few pixels; it can never move a word to another place.
 *
 * On a tablet the same columns and rows are used whichever way it is held. A
 * phone on its side is too low for that, so it has a grid of its own.
 */

export interface Size {
  width: number;
  height: number;
}

export interface LayoutOptions {
  /** The smallest a tile should be. */
  minTile: number;
  /** Pointing with the eyes or head: one grid of very large targets. */
  large: boolean;
  /** Any kind of pointing that rests to choose, which needs roomier controls. */
  pointer: boolean;
  /** How many suggested sentences were asked for, besides the exact words. */
  count: number;
  /** Whether the row of likely next words is wanted. */
  predictions: boolean;
  /** Whether room is kept for the line of notes under the sentences. */
  note: boolean;
}

export type LayoutMode =
  /** Message and sentences above the board. */
  | 'stacked'
  /** A tablet on its side: message and sentences beside the board, so the board keeps its height. */
  | 'side'
  /** A phone on its side: everything slim. */
  | 'low'
  | 'large';

export interface Frame {
  mode: LayoutMode;
  gap: number;
  /** The board's size when everything around it is its usual height. */
  board: Size;
  /** Suggested sentences that fit, besides the exact words. */
  count: number;
  suggestionColumns: number;
  suggestionHeight: number;
  showPredictions: boolean;
  predictionHeight: number;
  navHeight: number;
  panelWidth: number;
}

const clamp = (value: number, least: number, most: number) => Math.max(least, Math.min(most, value));

/** A phone on its side. */
export const isLow = (viewport: Size) => viewport.height <= 480;

/** Wide and tall enough for the message to sit beside the board. */
function isSide(viewport: Size): boolean {
  return !isLow(viewport) && viewport.width >= 800 && viewport.width > viewport.height * 1.1;
}

/**
 * @param viewport the window
 * @param inner    the room inside the app's margins
 */
export function frameFor(viewport: Size, inner: Size, options: LayoutOptions): Frame {
  const { minTile, large, pointer, note } = options;
  const low = isLow(viewport);
  const gap = low ? 6 : 8;
  const mode: LayoutMode = large ? 'large' : low ? 'low' : isSide(viewport) ? 'side' : 'stacked';

  if (mode === 'large') {
    // The row of sentences gets the full size: speaking the wrong sentence is the costliest mistake. The row of
    // controls sits against the bottom of the screen, where a pointer that overshoots still lands on it, so it can
    // be a little shorter.
    const suggestionHeight = Math.round(Math.max(low ? 84 : 96, Math.min(minTile * 0.92, viewport.height * 0.3)));
    const navHeight = Math.round(Math.max(low ? 76 : 96, Math.min(minTile * 0.7, viewport.height * 0.26)));
    const strip = low ? 40 : 52;
    const board = { width: inner.width, height: inner.height - strip - suggestionHeight - navHeight - gap * 3 };
    return { mode, gap, board, count: options.count, suggestionColumns: 1, suggestionHeight, showPredictions: false, predictionHeight: 0, navHeight, panelWidth: 0 };
  }

  const navHeight = Math.round(Math.max(low ? 48 : 58, pointer ? Math.min(96, minTile * 0.66) : 0));
  // The next-word row is left out where rows are scarce.
  const showPredictions = options.predictions && !low;
  const predictionHeight = Math.round(clamp(minTile * 0.8, 66, 104));
  const below = navHeight + gap + (showPredictions ? predictionHeight + gap : 0);

  if (mode === 'side') {
    const panelWidth = Math.round(clamp(viewport.width * 0.28, 270, 360));
    const slots = options.count + 1;
    // What is left once the message has a fair share and the note its line, shared between the sentences.
    const room = inner.height - Math.max(184, inner.height * 0.3) - 26 - gap - 6 * (slots - 1);
    const suggestionHeight = Math.round(clamp(room / slots, pointer ? Math.max(60, minTile * 0.6) : 60, 104));
    const board = { width: inner.width - panelWidth - gap, height: inner.height - below };
    return { mode, gap, board, count: options.count, suggestionColumns: 1, suggestionHeight, showPredictions, predictionHeight, navHeight, panelWidth };
  }

  // On a short screen the board needs the room more than a third suggestion does.
  const count = !low && viewport.height < 700 ? Math.min(options.count, 2) : options.count;
  const suggestionColumns = low ? count + 1 : viewport.width >= 720 ? 2 : 1;
  const roomy = viewport.width >= 600 && viewport.height >= 900;
  const suggestionHeight = Math.round(Math.max(low ? 44 : roomy ? 60 : 54, pointer ? minTile * 0.5 : 0));
  const suggestionRows = Math.ceil((count + 1) / suggestionColumns);
  const strip = low ? 50 : 62;
  const above = strip + gap + suggestionRows * suggestionHeight + (suggestionRows - 1) * 6 + (note && !low ? 18 + gap : 0) + gap;
  const board = { width: inner.width, height: inner.height - above - below };
  return { mode, gap, board, count, suggestionColumns, suggestionHeight, showPredictions, predictionHeight, navHeight, panelWidth: 0 };
}

export type Grid = [columns: number, rows: number];

const across = (length: number, count: number, gap: number) => (length - gap * (count - 1)) / count;

/** As many tiles as fit one way of holding the screen. */
export function gridFor(frame: Frame, minTile: number): Grid {
  const { board, gap, mode } = frame;
  const cols = clamp(Math.floor((board.width + gap) / (minTile + gap)) || 2, 2, 12);
  // Large targets may be a fifth shorter than they are wide: that often buys a second row, which is what lets
  // a group of four open into four full targets on a phone.
  const rows = clamp(Math.floor((board.height + gap) / (minTile * (mode === 'large' ? 0.8 : 0.94) + gap)) || 1, 1, 10);
  return [cols, rows];
}

/**
 * One grid that suits the screen held either way: as many tiles as possible
 * with none much smaller than it should be, upright or on its side.
 */
export function sharedGrid(frames: Frame[], minTile: number): Grid {
  let best: Grid | null = null;
  let bestScore = 0;
  for (let cols = 2; cols <= 12; cols++) {
    for (let rows = 1; rows <= 10; rows++) {
      const sizes = frames.map(({ board, gap }) => ({ width: across(board.width, cols, gap), height: across(board.height, rows, gap) }));
      if (sizes.some((tile) => tile.width < minTile * 0.9 || tile.height < minTile * 0.82)) continue;
      // More words first; between equals, the squarer tile.
      const squareness = Math.min(...sizes.map((tile) => Math.min(tile.width / tile.height, tile.height / tile.width)));
      const score = cols * rows + squareness;
      if (score > bestScore) {
        best = [cols, rows];
        bestScore = score;
      }
    }
  }
  return best ?? gridFor(frames[0], minTile);
}

/** The grid that shows a whole short board (the alphabet) on one page with the largest tiles, or null if it cannot. */
export function onePageGrid(frames: Frame[], cells: number, minTile: number): Grid | null {
  const limits = frames.map((frame) => gridFor(frame, minTile));
  const maxCols = Math.min(...limits.map(([cols]) => cols));
  const maxRows = Math.min(...limits.map(([, rows]) => rows));
  let best: Grid | null = null;
  let bestSize = 0;
  for (let cols = 2; cols <= maxCols; cols++) {
    const rows = Math.ceil(cells / cols);
    if (rows > maxRows) continue;
    const size = Math.min(...frames.map(({ board, gap }) => Math.min(across(board.width, cols, gap), across(board.height, rows, gap))));
    if (size > bestSize + 0.5) {
      bestSize = size;
      best = [cols, rows];
    }
  }
  return best;
}

/**
 * The window as it would be with the screen turned, or null when that is not
 * worth planning for: a phone (too low on its side), a computer (does not
 * turn), or an app sharing the screen with another.
 */
export function turnedViewport(viewport: Size, screen: Size, touch: boolean): Size | null {
  if (!touch) return null;
  const long = Math.max(screen.width, screen.height);
  const short = Math.min(screen.width, screen.height);
  if (short < 600) return null;
  const upright = viewport.height >= viewport.width;
  // Some devices report the screen as it is held and some always upright, so work from its two sides.
  const now = upright ? { width: short, height: long } : { width: long, height: short };
  if (viewport.width < now.width * 0.9) return null;
  // The browser's own bars take the same height whichever way it is held.
  const bars = Math.max(0, now.height - viewport.height);
  return { width: now.height, height: now.width - bars };
}
