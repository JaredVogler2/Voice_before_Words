import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { modelKey, screenFlipped } from '../src/access/controller';
import { DRAFT_LIFE_MS, restoreDraft } from '../src/state/talk';
import { buildVocabulary } from '../src/state/words';
import { planMove } from '../src/ui/navigate';

const cells = (vocabulary: ReturnType<typeof buildVocabulary>) => vocabulary.board('home')!.items;

describe('hidden words', () => {
  const all = cells(buildVocabulary({ hiddenWords: [], customWords: [] }));

  test('leave a gap, so that every other word stays where it is', () => {
    const kept = cells(buildVocabulary({ hiddenWords: ['stop'], customWords: [] }, true));
    expect(kept).toHaveLength(all.length);
    all.forEach((item, index) => expect(kept[index]).toEqual(item.kind === 'word' && item.id === 'stop' ? { kind: 'gap', id: 'stop' } : item));
  });

  test('close up when that is preferred, and leave nothing empty at the end of a board', () => {
    expect(cells(buildVocabulary({ hiddenWords: ['stop'], customWords: [] }))).toHaveLength(all.length - 1);
    const last = all[all.length - 1];
    expect(last.kind).toBe('word');
    if (last.kind === 'word') expect(cells(buildVocabulary({ hiddenWords: [last.id], customWords: [] }, true))).toHaveLength(all.length - 1);
  });
});

describe('an unfinished message', () => {
  const now = 1_000_000_000;
  const draft = { tokens: [{ id: 'want', text: 'want' }, { id: 'my-1', text: 'Biscuit' }], typed: 'da', at: now - 60_000 };

  test('comes back with its pictures, the person\'s own words included', () => {
    const custom = [{ id: 'my-1', label: 'Biscuit', category: 'people' }] as never;
    const restored = restoreDraft(draft, now, custom)!;
    expect(restored.tokens.map((token) => token.text)).toEqual(['want', 'Biscuit']);
    expect(restored.tokens.every((token) => token.word)).toBe(true);
    expect(restored.typed).toBe('da');
  });

  test('is let go when it is old, empty or damaged', () => {
    expect(restoreDraft({ ...draft, at: now - DRAFT_LIFE_MS - 1 }, now, [])).toBeNull();
    expect(restoreDraft({ tokens: [], typed: '', at: now }, now, [])).toBeNull();
    for (const bad of [null, undefined, 7, 'x', {}, { tokens: 3, at: now }, { tokens: [null, { id: 4 }], at: now }]) expect(restoreDraft(bad, now, [])).toBeNull();
  });
});

describe('moving between screens', () => {
  test('going up steps back to the screen that is already there', () => {
    expect(planMove('/', '/settings', [])).toEqual({ kind: 'push', trail: ['/'] });
    expect(planMove('/settings/voice', '/settings', ['/', '/settings'])).toEqual({ kind: 'back', steps: 1 });
    expect(planMove('/settings/voice', '/', ['/', '/settings'])).toEqual({ kind: 'back', steps: 2 });
    expect(planMove('/', '/', [])).toEqual({ kind: 'none' });
  });

  test('a screen the app was opened on is replaced, so Back does not return to it', () => {
    expect(planMove('/settings/voice', '/settings', [])).toEqual({ kind: 'replace', trail: [] });
    expect(planMove('/welcome', '/calibrate', [])).toEqual({ kind: 'replace', trail: [] });
    expect(planMove('/', '/welcome', [])).toEqual({ kind: 'replace', trail: [] });
  });
});

describe('calibration', () => {
  test('is kept apart for a screen turned upside down, where the camera is on the other side', () => {
    const size = { width: 1180, height: 820 };
    expect(screenFlipped('landscape-primary')).toBe(false);
    expect(screenFlipped('landscape-secondary')).toBe(true);
    expect(screenFlipped(undefined)).toBe(false);
    expect(modelKey('gaze', size, false)).toBe('gaze:landscape'); // unchanged, so saved calibrations still count
    expect(modelKey('gaze', size, true)).not.toBe(modelKey('gaze', size, false));
  });
});

describe('storage', () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  test('a full device never stops anyone talking, and says that saving is not working', async () => {
    let full = true;
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem(name: string, value: string) {
        if (full) throw new Error('QuotaExceededError');
        kept.set(name, value);
      },
      removeItem: (name: string) => void kept.delete(name),
    });
    const { onSavingFails, safeStorage, savingFails } = await import('../src/state/storage');
    const heard: boolean[] = [];
    onSavingFails((failing) => heard.push(failing));
    const storage = safeStorage();
    storage.setItem('a', '1');
    expect(savingFails()).toBe(true);
    full = false;
    storage.setItem('a', '2');
    expect(savingFails()).toBe(false);
    expect(kept.get('a')).toBe('2');
    expect(heard).toEqual([true, false]);
  });

  test('reads back what could not be saved, for as long as the app is open', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => 'old',
      setItem() {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => undefined,
    });
    const { safeStorage } = await import('../src/state/storage');
    const storage = safeStorage();
    storage.setItem('a', 'new');
    expect(storage.getItem('a')).toBe('new');
  });
});
