import { statSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NaturalSpeech, type Engine, type NaturalParts } from '../src/speech/natural';
import { BYTES } from '../src/speech/naturalEngine';
import { DownloadError, downloadFiles, haveFiles } from '../src/speech/naturalFiles';
import { FIRST_VOICES, firstVoiceFor, forModel, NATURAL_VOICES, naturalUri, naturalVoice, VOICE_FILES } from '../src/speech/naturalVoices';
import { expectedSeconds, mayStart } from '../src/speech/playback';
import { DEFAULT_SPEAK_OPTIONS, Speaker, type NaturalLike } from '../src/speech/speaker';
import { VoiceShaper } from '../src/speech/stretch';

const RATE = 24000;
const PIECE = 1920;

/** A steady note, `seconds` long. */
function note(hz: number, seconds: number): Float32Array {
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / RATE));
}

function pieces(pcm: Float32Array): Float32Array[] {
  const out: Float32Array[] = [];
  for (let i = 0; i < pcm.length; i += PIECE) out.push(pcm.slice(i, i + PIECE));
  return out;
}

function joined(parts: Float32Array[]): Float32Array {
  const out = new Float32Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The pitch of a note: how often it crosses zero going up, counted away from the ends. */
function pitchOf(pcm: Float32Array): number {
  const from = Math.floor(pcm.length * 0.2);
  const to = Math.floor(pcm.length * 0.8);
  let first = -1;
  let last = -1;
  let count = -1;
  for (let i = from + 1; i < to; i++) {
    if (pcm[i - 1] < 0 && pcm[i] >= 0) {
      const exact = i - pcm[i] / (pcm[i] - pcm[i - 1]);
      if (first < 0) first = exact;
      last = exact;
      count++;
    }
  }
  return (count * RATE) / (last - first);
}

describe('speed and pitch', () => {
  const shaped = (rate: number, pitch: number) => {
    const shaper = new VoiceShaper(rate, pitch);
    return joined([...pieces(note(180, 2)).map((piece) => shaper.push(piece)), shaper.flush()]);
  };

  test('at normal settings the sound is passed on untouched', () => {
    expect(shaped(1, 1)).toEqual(note(180, 2));
  });

  test.each([
    [0.5, 1],
    [1.6, 1],
    [1, 0.5],
    [1, 1.6],
    [1.3, 0.8],
    [0.5, 1.6],
    [1.6, 0.5],
  ])('speed %f and pitch %f each change only what they should', (rate, pitch) => {
    const out = shaped(rate, pitch);
    expect(out.length / RATE).toBeGreaterThan(2 / rate - 0.06);
    expect(out.length / RATE).toBeLessThan(2 / rate + 0.12);
    expect(Math.abs(pitchOf(out) / (180 * pitch) - 1)).toBeLessThan(0.02);
    expect(Math.max(...out)).toBeLessThan(0.56);
  });

  test('the joins do not click: no jump is bigger than the note itself makes', () => {
    const out = shaped(1.3, 1);
    const steepest = (0.5 * 2 * Math.PI * 180) / RATE;
    for (let i = 1; i < out.length - 1000; i++) expect(Math.abs(out[i] - out[i - 1])).toBeLessThan(steepest * 1.6);
  });
});

describe('when to start talking', () => {
  test('a fast device starts with the first piece', () => {
    expect(mayStart(0.08, 2, 3)).toBe(true);
    expect(mayStart(0, 2, 3)).toBe(false);
  });

  test('a slow one waits until the rest will be ready in time', () => {
    const pace = 0.5;
    const whole = 3;
    let ready = 0;
    while (!mayStart(ready, whole, pace)) ready += 0.08;
    // From then on: the rest takes this long to make, and there is at least that much to say.
    expect((whole - ready) / pace).toBeLessThanOrEqual(whole);
    expect(ready).toBeLessThan(whole);
  });

  test('it never waits for more than there will be', () => {
    expect(mayStart(5, expectedSeconds('Hello.'), 0.05)).toBe(true);
  });
});

describe('the list of voices', () => {
  test('every voice has its own id, and settings can tell them from the device’s', () => {
    expect(new Set(NATURAL_VOICES.map((voice) => voice.id)).size).toBe(NATURAL_VOICES.length);
    expect(naturalVoice(naturalUri('harper'))?.name).toBe('Harper');
    expect(naturalVoice('harper')).toBeUndefined();
    expect(naturalVoice(naturalUri('nobody'))).toBeUndefined();
    expect(NATURAL_VOICES.length).toBeGreaterThan(FIRST_VOICES);
  });

  test('the sizes checked after a download are those of the files themselves', () => {
    for (const file of VOICE_FILES.filter((item) => !item.url.startsWith('https:'))) expect(statSync(`public/${file.url}`).size, file.url).toBe(file.bytes);
    const engine = (path: string) => statSync(`node_modules/phonon-tts/${path}.wasm`).size;
    expect(BYTES).toEqual({
      single: engine('wasm/phonon_tts_bg'),
      singleBasic: engine('wasm/phonon_tts_simd_bg'),
      threads: engine('wasm-threads/phonon_tts_bg'),
      threadsBasic: engine('wasm-threads/phonon_tts_simd_bg'),
    });
  });

  test('a few words are put differently when they are the whole message, and only then', () => {
    expect(forModel('cold')).toBe('cold!');
    expect(forModel('Cold.')).toBe('Cold!');
    expect(forModel('I am cold.')).toBe('I am cold.');
    expect(forModel('Cold?')).toBe('Cold?');
    expect(forModel('Yes.')).toBe('Yes.');
  });

  test('the first one offered comes from the person’s part of the world', () => {
    expect(firstVoiceFor('en-US').lang).toBe('en-US');
    expect(firstVoiceFor('en-GB').lang).toBe('en-GB');
    expect(firstVoiceFor('en-AU').lang).toBe('en-GB');
  });
});

// ───────────────────────────────────────────────────────── downloading ──

describe('downloading', () => {
  const FILES = [
    { url: 'https://example.test/model', bytes: 6 },
    { url: 'natural/voice', bytes: 4 },
  ];
  let kept: Map<string, Response>;
  let full = false;

  beforeEach(() => {
    kept = new Map();
    full = false;
    const store = {
      match: async (url: string) => kept.get(url)?.clone(),
      put: async (url: string, response: Response) => {
        if (full) throw new DOMException('full', 'QuotaExceededError');
        kept.set(url, response);
      },
    };
    vi.stubGlobal('document', { baseURI: 'https://app.test/voice/' });
    vi.stubGlobal('caches', { has: async () => kept.size > 0, open: async () => store });
  });
  afterEach(() => vi.unstubAllGlobals());

  const serve = (answer: (url: string, attempt: number) => Response | Promise<Response>) => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      return answer(url, asked.filter((item) => item === url).length);
    });
    return asked;
  };
  const good = (url: string) => new Response(url.includes('model') ? 'abcdef' : 'wxyz');
  const get = (retryMs = [1, 1]) => downloadFiles(FILES, new AbortController().signal, () => undefined, retryMs);

  test('gets each file, keeps it, and says how far it has got', async () => {
    const asked = serve(good);
    const progress: number[] = [];
    expect(await haveFiles(FILES)).toBe(false);
    await downloadFiles(FILES, new AbortController().signal, (bytes) => progress.push(bytes));
    expect(asked).toEqual(['https://example.test/model', 'https://app.test/voice/natural/voice']);
    expect(progress.at(-1)).toBe(10);
    expect([...progress].sort((a, b) => a - b)).toEqual(progress);
    expect(await haveFiles(FILES)).toBe(true);
  });

  test('carries on from what is already here', async () => {
    serve(good);
    await get();
    kept.delete('https://app.test/voice/natural/voice');
    const asked = serve(good);
    await get();
    expect(asked).toEqual(['https://app.test/voice/natural/voice']);
  });

  test('tries again when the service is busy for a moment', async () => {
    serve((url, attempt) => (attempt === 1 ? new Response('We had to rate limit your IP', { status: 429 }) : good(url)));
    await get();
    expect(await haveFiles(FILES)).toBe(true);
  });

  test('a page that is not the file is never kept as if it were', async () => {
    serve(() => new Response('<html>Sign in to this Wi-Fi</html>'));
    await expect(get()).rejects.toMatchObject({ kind: 'damaged' });
    expect(kept.size).toBe(0);
  });

  test('says what went wrong', async () => {
    serve(() => new Response('', { status: 503 }));
    await expect(get()).rejects.toMatchObject({ kind: 'busy' });
    serve(() => Promise.reject(new TypeError('offline')));
    await expect(get()).rejects.toMatchObject({ kind: 'offline' });
    full = true;
    serve(good);
    await expect(get()).rejects.toMatchObject({ kind: 'space' });
  });

  test('stops when asked to, even while waiting to try again', async () => {
    const stop = new AbortController();
    serve(() => new Response('', { status: 503 }));
    const download = downloadFiles(FILES, stop.signal, () => undefined, [60_000]);
    setTimeout(() => stop.abort(), 5);
    await expect(download).rejects.toMatchObject({ name: 'AbortError' });
  });
});

// ─────────────────────────────────────────────────────────── the voice ──

/** An audio output that keeps time with the fake clock. */
function fakeOutput() {
  const heard: { at: number; samples: Float32Array }[] = [];
  const context = {
    state: 'running',
    destination: {},
    get currentTime() {
      return performance.now() / 1000;
    },
    resume: async () => undefined,
    createGain: () => ({ gain: { value: 1, setTargetAtTime() {} }, connect() {}, disconnect() {} }),
    createBuffer: (_: number, length: number, rate: number) => {
      const data = new Float32Array(length);
      return { duration: length / rate, getChannelData: () => data };
    },
    createBufferSource: () => ({
      buffer: null as { getChannelData(): Float32Array } | null,
      connect() {},
      stop() {},
      start(at: number) {
        heard.push({ at, samples: this.buffer!.getChannelData() });
      },
    }),
  };
  return { context: context as unknown as AudioContext, heard, raw: context };
}

interface Behaviour {
  /** What it makes for a sentence. */
  sound?: (text: string) => Float32Array[];
  /** Milliseconds to make each piece. */
  everyMs?: number;
  loadMs?: number;
  loadFails?: boolean;
  /** Stops making sound for good after this many pieces. */
  hangsAfter?: number;
  breaks?: boolean;
}

function setUp(behaviour: Behaviour = {}, parts: Partial<NaturalParts> = {}) {
  const output = fakeOutput();
  const asked: string[] = [];
  const state = { here: true, loads: 0, cancelled: 0, disposed: 0 };
  const engine: Engine = {
    sampleRate: RATE,
    addVoice: async () => undefined,
    dispose: () => void state.disposed++,
    stream(text) {
      asked.push(text);
      let live = true;
      return {
        cancel() {
          live = false;
          state.cancelled++;
        },
        async *[Symbol.asyncIterator]() {
          let count = 0;
          for (const piece of (behaviour.sound ?? (() => pieces(note(200, 0.8))))(text)) {
            await new Promise((resolve) => setTimeout(resolve, behaviour.everyMs ?? 5));
            if (behaviour.breaks) throw new Error('broken');
            if (behaviour.hangsAfter !== undefined && count++ >= behaviour.hangsAfter) await new Promise(() => undefined);
            if (!live) return;
            yield piece;
          }
        },
      };
    },
  };
  const voice = new NaturalSpeech({
    supported: () => true,
    have: async () => state.here,
    download: async (_, onProgress) => {
      onProgress(0.5);
      onProgress(1);
      state.here = true;
    },
    remove: async () => void (state.here = false),
    load: async () => {
      state.loads++;
      await new Promise((resolve) => setTimeout(resolve, behaviour.loadMs ?? 10));
      if (behaviour.loadFails) throw new Error('will not start');
      return engine;
    },
    voiceData: async () => new ArrayBuffer(8),
    createContext: () => output.context,
    spareContext: () => null,
    ...parts,
  });
  return { voice, output, asked, state, behaviour };
}

const SAY = { voice: 'harper', rate: 1, pitch: 1, volume: 1, patienceMs: 2500 };

describe('the natural voice', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => vi.useRealTimers());

  const ready = async (behaviour?: Behaviour, parts?: Partial<NaturalParts>) => {
    const set = setUp(behaviour, parts);
    const started = set.voice.start('harper');
    await vi.advanceTimersByTimeAsync(2000);
    expect(await started).toBe(true);
    set.output.heard.length = 0;
    set.asked.length = 0;
    return set;
  };
  const finish = async <T,>(promise: Promise<T>, ms = 8000): Promise<T> => {
    await vi.advanceTimersByTimeAsync(ms);
    return promise;
  };

  test('downloads only when asked, and then can be started', async () => {
    const { voice, state } = setUp();
    state.here = false;
    expect(await voice.check()).toBe(false);
    expect(voice.current.status).toBe('absent');
    expect(await finish(voice.start('harper'))).toBe(false);
    expect(state.loads).toBe(0);
    expect(await voice.install()).toBe(true);
    expect(voice.current.status).toBe('saved');
    expect(await finish(voice.start('harper'))).toBe(true);
    expect(voice.current.status).toBe('ready');
  });

  test('explains a download that failed, and says nothing about one that was stopped', async () => {
    const failing = setUp({}, { download: () => Promise.reject(new DownloadError('busy')) });
    failing.state.here = false;
    await failing.voice.check();
    expect(await failing.voice.install()).toBe(false);
    expect(failing.voice.current).toMatchObject({ status: 'absent', problem: expect.stringMatching(/busy/) });

    const stopped = setUp({}, { download: (signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason))) });
    stopped.state.here = false;
    await stopped.voice.check();
    const installing = stopped.voice.install();
    expect(stopped.voice.current.status).toBe('downloading');
    stopped.voice.cancelInstall();
    expect(await installing).toBe(false);
    expect(stopped.voice.current).toMatchObject({ status: 'absent', problem: '' });
  });

  test('says every part of a sentence once, in order, without a gap', async () => {
    const { voice, output } = await ready();
    expect(await finish(voice.say('I need help.', SAY).done)).toBe('said');
    expect(joined(output.heard.map((item) => item.samples))).toEqual(note(200, 0.8));
    for (let i = 1; i < output.heard.length; i++) {
      const before = output.heard[i - 1];
      expect(output.heard[i].at).toBeCloseTo(before.at + before.samples.length / RATE, 6);
    }
  });

  test('starts before the sentence is finished being made', async () => {
    const { voice, output } = await ready({ everyMs: 30 });
    void voice.say('I need help.', SAY);
    await vi.advanceTimersByTimeAsync(100);
    expect(output.heard.length).toBeGreaterThan(0);
    expect(output.heard.length).toBeLessThan(4);
  });

  test('on a slow device it waits first, rather than breaking off in the middle', async () => {
    const text = 'I need help with this please.';
    const seconds = expectedSeconds(text);
    const { voice, output } = await ready({ everyMs: 160, sound: () => pieces(note(200, seconds)) });
    expect(voice.current.pace).toBeLessThan(0.6);
    expect(await finish(voice.say(text, SAY).done, 15_000)).toBe('said');
    for (let i = 1; i < output.heard.length; i++) {
      const before = output.heard[i - 1];
      expect(output.heard[i].at - (before.at + before.samples.length / RATE)).toBeLessThan(0.001);
    }
  });

  test('a device that starts quickly and then slows down is not taken at its word', async () => {
    const text = 'I need help with this please.';
    const seconds = expectedSeconds(text);
    const { voice, output, behaviour } = await ready({ everyMs: 130, sound: () => pieces(note(200, seconds)) });
    await finish(voice.say('Something else to begin with.', SAY).done, 15_000);
    output.heard.length = 0;
    // The first ten pieces in no time at all, the rest slowly.
    let count = 0;
    Object.defineProperty(behaviour, 'everyMs', { get: () => (count++ < 10 ? 20 : 130) });
    expect(await finish(voice.say(text, SAY).done, 15_000)).toBe('said');
    for (let i = 1; i < output.heard.length; i++) {
      const before = output.heard[i - 1];
      expect(output.heard[i].at - (before.at + before.samples.length / RATE)).toBeLessThan(0.001);
    }
  });

  test('leaves off the silence before and after, but keeps a pause in the middle', async () => {
    const hush = new Float32Array(PIECE);
    const sound = [hush, note(200, 0.08), hush, hush, note(200, 0.08), hush, hush, hush, hush, hush];
    const { voice, output } = await ready({ sound: () => sound });
    await finish(voice.say('Yes. No.', SAY).done);
    // One short silence is kept at the end, so the last sound is not cut close.
    expect(output.heard.map((item) => Math.max(...item.samples) > 0)).toEqual([true, false, false, true, false]);
  });

  test('a sentence said again is played from memory, in the speed now chosen', async () => {
    const { voice, output, asked } = await ready();
    await finish(voice.say('Yes.', SAY).done);
    output.heard.length = 0;
    expect(await finish(voice.say('Yes.', { ...SAY, rate: 1.5 }).done)).toBe('said');
    expect(asked).toEqual(['Yes.']);
    const seconds = joined(output.heard.map((item) => item.samples)).length / RATE;
    expect(seconds).toBeLessThan(0.62);
    await finish(voice.say('Yes.', { ...SAY, voice: 'easton' }).done);
    expect(asked).toEqual(['Yes.', 'Yes.']);
  });

  test('stops at once when told to', async () => {
    const { voice, state } = await ready({ everyMs: 100 });
    const saying = voice.say('A long sentence.', SAY);
    await vi.advanceTimersByTimeAsync(250);
    saying.stop();
    expect(await saying.done).toBe('stopped');
    expect(state.cancelled).toBeGreaterThan(0);
    expect(voice.current.status).toBe('ready');
  });

  test('cutting one sentence off for another does not take the sound away from the new one', async () => {
    const session = { type: 'auto' };
    vi.stubGlobal('navigator', { audioSession: session });
    const { voice } = await ready({ everyMs: 50 });
    const first = voice.say('First.', SAY);
    await vi.advanceTimersByTimeAsync(120);
    expect(session.type).toBe('playback');
    first.stop();
    const second = voice.say('Second.', SAY);
    await vi.advanceTimersByTimeAsync(120);
    expect(await first.done).toBe('stopped');
    expect(session.type).toBe('playback');
    expect(await finish(second.done)).toBe('said');
    expect(session.type).toBe('auto');
    vi.unstubAllGlobals();
  });

  test('gives up within a few seconds if it gets stuck, and starts afresh next time', async () => {
    const { voice, state, behaviour } = await ready();
    behaviour.hangsAfter = 2;
    const saying = voice.say('I need help.', SAY);
    expect(await finish(saying.done, 4500)).toBe('failed');
    expect(state.disposed).toBe(1);
    behaviour.hangsAfter = undefined;
    expect(await finish(voice.say('I need help.', SAY).done)).toBe('said');
    expect(state.loads).toBe(2);
  });

  test('stops trying after failing three times in a row', async () => {
    const { voice, state } = setUp({ loadFails: true });
    for (let i = 0; i < 3; i++) expect(await finish(voice.say('Hello.', SAY).done)).toBe('failed');
    expect(voice.current.status).toBe('broken');
    expect(voice.available).toBe(false);
    expect(await finish(voice.say('Hello.', SAY).done)).toBe('failed');
    expect(state.loads).toBe(3);
  });

  test('does not hold a conversation up while it is starting', async () => {
    const { voice } = setUp({ loadMs: 10_000 });
    const began = Date.now();
    let took = 0;
    const saying = voice.say('Hello.', SAY).done.then((result) => {
      took = Date.now() - began;
      return result;
    });
    expect(await finish(saying, 3000)).toBe('failed');
    expect(took).toBeLessThanOrEqual(2600);
    await vi.advanceTimersByTimeAsync(9000);
    expect(voice.current.status).toBe('ready');
  });

  test('says it failed when the browser will not let it make a sound', async () => {
    const set = await ready();
    set.output.raw.state = 'suspended';
    expect(await finish(set.voice.say('Hello.', SAY).done)).toBe('failed');
    expect(set.voice.current.status).toBe('ready');
  });

  test('nothing to say is not a fault in the voice', async () => {
    const { voice, behaviour } = await ready();
    behaviour.sound = () => [new Float32Array(PIECE)];
    for (let i = 0; i < 4; i++) expect(await finish(voice.say('…', SAY).done)).toBe('failed');
    expect(voice.current.status).toBe('ready');
  });

  test('removing it in the middle of a sentence leaves it removed', async () => {
    const { voice } = await ready({ everyMs: 100 });
    const saying = voice.say('A long sentence.', SAY);
    await vi.advanceTimersByTimeAsync(150);
    await voice.remove();
    await finish(saying.done);
    expect(voice.current.status).toBe('absent');
  });

  test('an old browser is told so, and nothing is tried', async () => {
    const { voice, state } = setUp({}, { supported: () => false });
    expect(await finish(voice.start('harper'))).toBe(false);
    expect(voice.current.status).toBe('unsupported');
    expect(state.loads).toBe(0);
  });
});

// ─────────────────────────────────────────────────────── never silent ──

describe('speaking with a natural voice chosen', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  type FakeUtterance = { text: string; voice?: { voiceURI: string }; onstart?: (e: object) => void; onend?: (e: object) => void };
  const device = () => {
    const spoken: FakeUtterance[] = [];
    const list = ['Best (Premium)', 'Chosen'].map((name) => ({ voiceURI: name, name, lang: 'en-US', localService: true, default: false }));
    return {
      spoken,
      synth: {
        getVoices: () => list as unknown as SpeechSynthesisVoice[],
        cancel() {},
        speak(utterance: unknown) {
          const item = utterance as FakeUtterance;
          spoken.push(item);
          setTimeout(() => item.onstart?.({}), 5);
          setTimeout(() => item.onend?.({}), 100);
        },
      },
      make: (text: string) => ({ text }) as unknown as SpeechSynthesisUtterance,
    };
  };
  const natural = (result: 'said' | 'failed' | 'never', available = true) => {
    const said: string[] = [];
    let stops = 0;
    const like: NaturalLike = {
      available,
      unlock() {},
      say(text) {
        said.push(text);
        let halt: () => void = () => undefined;
        const done = new Promise<'said' | 'failed' | 'stopped'>((resolve) => {
          halt = () => resolve('stopped');
          if (result !== 'never') setTimeout(() => resolve(result), 50);
        });
        return {
          done,
          stop() {
            stops++;
            halt();
          },
        };
      },
    };
    return { like, said, stops: () => stops };
  };
  const OPTIONS = { ...DEFAULT_SPEAK_OPTIONS, voiceUri: naturalUri('harper'), backupUri: 'Chosen' };

  test('it speaks, and the device’s voice keeps quiet', async () => {
    const own = device();
    const voice = natural('said');
    const done = new Speaker(own.synth, own.make, voice.like).speak('Hello.', OPTIONS);
    await vi.advanceTimersByTimeAsync(500);
    expect(await done).toEqual({ outcome: 'said' });
    expect(voice.said).toEqual(['Hello.']);
    expect(own.spoken).toHaveLength(0);
  });

  test('if it fails, the whole sentence is said in the device’s voice that was chosen before', async () => {
    const own = device();
    const speaker = new Speaker(own.synth, own.make, natural('failed').like);
    const changes: boolean[] = [];
    speaker.onChange((value) => changes.push(value));
    const done = speaker.speak('Hello.', OPTIONS);
    await vi.advanceTimersByTimeAsync(500);
    expect(await done).toEqual({ outcome: 'said' });
    expect(own.spoken.map((item) => [item.text, item.voice?.voiceURI])).toEqual([['Hello.', 'Chosen']]);
    // Never "finished" in between: the microphone must not start listening to the app itself.
    expect(changes).toEqual([true, false]);
  });

  test('if it is not on this device, the device’s voice speaks at once', async () => {
    const own = device();
    const voice = natural('said', false);
    const done = new Speaker(own.synth, own.make, voice.like).speak('Hello.', OPTIONS);
    await vi.advanceTimersByTimeAsync(500);
    expect(await done).toEqual({ outcome: 'said' });
    expect(voice.said).toHaveLength(0);
    expect(own.spoken[0].voice?.voiceURI).toBe('Chosen');
  });

  test('with no voice on the device at all, it can still speak', async () => {
    const said = new Speaker(undefined, undefined, natural('said').like);
    expect(said.supported).toBe(true);
    const done = said.speak('Hello.', OPTIONS);
    await vi.advanceTimersByTimeAsync(500);
    expect(await done).toEqual({ outcome: 'said' });

    const failed = new Speaker(undefined, undefined, natural('failed').like).speak('Hello.', OPTIONS);
    await vi.advanceTimersByTimeAsync(500);
    expect(await failed).toEqual({ outcome: 'failed', reason: 'engine' });
  });

  test('stopping it does not make the device’s voice say it instead', async () => {
    const own = device();
    const voice = natural('never');
    const speaker = new Speaker(own.synth, own.make, voice.like);
    const done = speaker.speak('Hello.', OPTIONS);
    await vi.advanceTimersByTimeAsync(20);
    speaker.stop();
    expect(await done).toEqual({ outcome: 'stopped' });
    await vi.advanceTimersByTimeAsync(500);
    expect(voice.stops()).toBe(1);
    expect(own.spoken).toHaveLength(0);
    expect(speaker.isSpeaking).toBe(false);
  });
});
