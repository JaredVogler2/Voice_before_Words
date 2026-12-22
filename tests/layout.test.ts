import { describe, expect, test } from 'vitest';
import { frameFor, gridFor, onePageGrid, sharedGrid, turnedViewport, type LayoutOptions, type Size } from '../src/ui/boardLayout';

const OPTIONS: LayoutOptions = { minTile: 94, large: false, pointer: false, count: 3, predictions: true, note: false };
const inside = (size: Size): Size => ({ width: size.width - 16, height: size.height - 16 });
const frame = (width: number, height: number, change: Partial<LayoutOptions> = {}) => frameFor({ width, height }, inside({ width, height }), { ...OPTIONS, ...change });

const TABLETS: [string, number, number][] = [
  ['8 inch', 600, 960],
  ['iPad mini', 744, 1133],
  ['iPad 11', 820, 1180],
  ['iPad Pro 13', 1024, 1366],
  ['Android 10 inch', 800, 1280],
];

describe('where things go', () => {
  test('the message sits above the board upright, beside it on a tablet on its side, and slim on a phone on its side', () => {
    expect(frame(820, 1180).mode).toBe('stacked');
    expect(frame(1180, 820).mode).toBe('side');
    expect(frame(852, 393).mode).toBe('low');
    expect(frame(393, 852).mode).toBe('stacked');
    expect(frame(1180, 820, { large: true }).mode).toBe('large');
  });

  test('a tablet on its side gives most of its height to the board', () => {
    for (const [, short, long] of TABLETS) expect(frame(long, short).board.height / short).toBeGreaterThan(0.7);
  });
});

describe('one grid for both ways of holding a tablet', () => {
  test.each(TABLETS)('%s: the same tiles, none much smaller than asked for', (_, short, long) => {
    const minTile = short < 700 ? 84 : 92;
    const upright = frame(short, long, { minTile });
    const flat = frame(long, short, { minTile });
    const [cols, rows] = sharedGrid([upright, flat], minTile);
    // Working it out from the other side gives the same answer.
    expect(sharedGrid([flat, upright], minTile)).toEqual([cols, rows]);
    expect(cols * rows).toBeGreaterThanOrEqual(24);
    for (const { board, gap } of [upright, flat]) {
      expect((board.width - gap * (cols - 1)) / cols).toBeGreaterThanOrEqual(minTile * 0.9);
      expect((board.height - gap * (rows - 1)) / rows).toBeGreaterThanOrEqual(minTile * 0.82);
    }
  });

  test('impossible sizes still give a usable grid', () => {
    const tiny = frame(240, 300, { minTile: 200 });
    const [cols, rows] = sharedGrid([tiny], 200);
    expect(cols).toBeGreaterThanOrEqual(2);
    expect(rows).toBeGreaterThanOrEqual(1);
    expect(gridFor(tiny, 200)).toEqual([cols, rows]);
  });

  test('the alphabet goes on one page when it can', () => {
    const [cols, rows] = onePageGrid([frame(393, 852, { minTile: 52 })], 28, 52)!;
    expect(cols * rows).toBeGreaterThanOrEqual(28);
    expect(onePageGrid([frame(393, 852)], 200, 94)).toBeNull();
  });
});

describe('planning for the screen being turned', () => {
  test('a tablet is planned for both ways, however the device reports its screen', () => {
    expect(turnedViewport({ width: 820, height: 1180 }, { width: 820, height: 1180 }, true)).toEqual({ width: 1180, height: 820 });
    // iPad reports its screen upright whichever way it is held
    expect(turnedViewport({ width: 1180, height: 820 }, { width: 820, height: 1180 }, true)).toEqual({ width: 820, height: 1180 });
    // the browser's own bars are taken off the turned screen too
    expect(turnedViewport({ width: 820, height: 1100 }, { width: 820, height: 1180 }, true)).toEqual({ width: 1180, height: 740 });
  });

  test('phones, computers and shared screens are not', () => {
    expect(turnedViewport({ width: 393, height: 852 }, { width: 393, height: 852 }, true)).toBeNull();
    expect(turnedViewport({ width: 1400, height: 900 }, { width: 1440, height: 900 }, false)).toBeNull();
    expect(turnedViewport({ width: 580, height: 820 }, { width: 820, height: 1180 }, true)).toBeNull();
  });
});
