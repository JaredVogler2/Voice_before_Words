import { describe, expect, test } from 'vitest';
import { DEFAULT_TOUCH, TouchChooser, type TouchArea, type TouchSettings } from '../src/access/touch';

/** Two tiles side by side with an 8 px gap, and a third far away. */
const AREAS: TouchArea[] = [
  { id: 'a', x: 0, y: 0, width: 94, height: 94 },
  { id: 'b', x: 102, y: 0, width: 94, height: 94 },
  { id: 'far', x: 500, y: 500, width: 94, height: 94 },
];
const at = (x: number, y = 47) => ({ x, y });
const chooser = (change: Partial<TouchSettings> = {}) => new TouchChooser({ ...DEFAULT_TOUCH, ...change });
const press = (touch: TouchChooser, from: number, to: number, start: number, length = 80, finger = 1) => {
  touch.down(finger, at(from), AREAS, start);
  touch.move(finger, at(to), AREAS);
  return touch.up(finger, at(to), AREAS, start + length);
};

describe('a touch', () => {
  test('counts however far it slides inside the tile', () => {
    expect(press(chooser(), 5, 90, 0)).toBe('a');
  });

  test('sliding a little over the edge still counts, sliding right off is a way out', () => {
    expect(press(chooser(), 60, 98, 0)).toBe('a');
    expect(press(chooser(), 60, 150, 0)).toBeNull();
    expect(press(chooser(), 60, 300, 0)).toBeNull();
  });

  test('can choose where it landed, or where it lifts', () => {
    expect(press(chooser({ slide: 'first' }), 60, 150, 0)).toBe('a');
    expect(press(chooser({ slide: 'last' }), 60, 150, 0)).toBe('b');
    expect(press(chooser({ slide: 'last' }), 60, 300, 0)).toBeNull();
  });

  test('can be required to last', () => {
    const touch = chooser({ holdMs: 500 });
    expect(press(touch, 40, 40, 0, 300)).toBeNull();
    touch.down(1, at(40), AREAS, 1000);
    expect(touch.pressing(1250).get('a')).toBeCloseTo(0.5);
    expect(touch.up(1, at(40), AREAS, 1600)).toBe('a');
  });

  test('a bouncing finger chooses once, and a deliberate repeat still works', () => {
    const touch = chooser();
    expect(press(touch, 40, 40, 0, 40)).toBe('a');
    expect(press(touch, 42, 42, 130, 40)).toBeNull();
    expect(press(touch, 41, 41, 260, 40)).toBeNull();
    expect(press(touch, 40, 40, 900, 40)).toBe('a');
  });

  test('a double letter typed quickly is two letters', () => {
    // Fingers 130 ms apart: a slip on a word, "ll" on a letter.
    for (const [quick, second] of [[true, 'a'], [false, null]] as const) {
      const touch = chooser();
      const areas = AREAS.map((area) => ({ ...area, quick }));
      touch.down(1, at(40), areas, 0);
      expect(touch.up(1, at(40), areas, 70)).toBe('a');
      touch.down(1, at(40), areas, 200);
      expect(touch.up(1, at(40), areas, 270)).toBe(second);
    }
  });

  test('typing quickly on different tiles is never taken for a bounce', () => {
    const touch = chooser();
    expect(press(touch, 30, 30, 0, 40)).toBe('a');
    expect(press(touch, 160, 160, 90, 40)).toBe('b');
  });

  test('a hand resting on the glass does not get in the way, and chooses nothing when it lifts', () => {
    const touch = chooser();
    touch.down(1, { x: 540, y: 540 }, AREAS, 0);
    touch.down(2, at(40), AREAS, 200);
    expect(touch.up(2, at(40), AREAS, 280)).toBe('a');
    expect(touch.up(1, { x: 540, y: 540 }, AREAS, 900)).toBeNull();
  });

  test('chooses nothing when what it pressed has gone, or the device took the touch away', () => {
    const touch = chooser();
    touch.down(1, at(40), AREAS, 0);
    expect(touch.up(1, at(40), AREAS.slice(1), 80)).toBeNull();
    touch.down(2, at(40), AREAS, 1000);
    touch.cancel(2);
    expect(touch.up(2, at(40), AREAS, 1080)).toBeNull();
  });
});
