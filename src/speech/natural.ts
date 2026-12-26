import { engineFiles } from './naturalEngine';
import { DownloadError, downloadFiles, haveFiles, keepOnly, openFile, removeFiles } from './naturalFiles';
import { forModel, MODEL_FILES, NATURAL_VOICES, VOICE_FILES, voiceFile } from './naturalVoices';
import { Playback, expectedSeconds, mayStart } from './playback';
import { soundContext } from './sounds';
import { VoiceShaper } from './stretch';

/**
 * A natural voice, made on this device by a small speech model.
 *
 * It is an extra. The device's own voices are always there, and `Speaker` uses
 * them whenever this cannot speak: not downloaded, still starting, or broken.
 * So everything here either makes sound or says promptly that it did not.
 */

export type NaturalStatus =
  /** Not known yet whether it is downloaded. */
  | 'checking'
  /** This browser cannot run it. */
  | 'unsupported'
  | 'absent'
  | 'downloading'
  /** Downloaded, but not started: it starts when it is first needed. */
  | 'saved'
  | 'loading'
  | 'ready'
  /** Downloaded, but it will not run here. */
  | 'broken';

export interface NaturalSnapshot {
  status: NaturalStatus;
  /** How much of the download is here, 0 to 1. */
  progress: number;
  /** What went wrong, for a person to read. */
  problem: string;
  /** Seconds of speech made each second, once known. Under 1, there is a wait before a sentence. */
  pace: number;
}

export interface SayOptions {
  voice: string;
  rate: number;
  pitch: number;
  volume: number;
  /** How long to wait for the voice to start up, if it has not yet. */
  patienceMs: number;
}

export type SayResult = 'said' | 'stopped' | 'failed';

/** What this file needs from the speech engine, so tests can stand in for it. */
export interface Engine {
  sampleRate: number;
  addVoice(name: string, source: string): Promise<void>;
  stream(text: string, options: { voice: string }): AsyncIterable<Float32Array> & { cancel(): void };
  dispose(): void;
}

/** The browser-dependent parts, replaceable in tests. */
export interface NaturalParts {
  supported(): boolean;
  have(): Promise<boolean>;
  /** `onProgress` is told how much is here, 0 to 1. */
  download(signal: AbortSignal, onProgress: (part: number) => void): Promise<void>;
  remove(): Promise<void>;
  load(): Promise<Engine>;
  voiceUrl(id: string): Promise<string>;
  createContext(): AudioContext;
  /** Another way out to the loudspeaker, for when a new one is not allowed to make sound yet. */
  spareContext(): AudioContext | null;
}

/** With the voice running, no sound for this long means it is stuck. */
const STUCK_MS = 4000;
/** A sentence said again is played from memory. This many are kept. */
const REMEMBERED = 24;
/** How much of the measured speed to count on, when deciding whether to start talking. */
const CAUTION = 0.85;
/** Quieter than this is silence. */
const SILENCE = 0.005;
/** After this many failures in one visit, stop trying. */
const MAX_FAILURES = 3;

const PROBLEMS: Record<DownloadError['kind'], string> = {
  offline: 'The download stopped. Check the internet connection and try again. It carries on from where it got to.',
  busy: 'The download service is busy. Wait a few minutes and try again.',
  damaged: 'The files did not arrive properly. Check that the internet connection works in other apps, then try again.',
  space: 'This browser could not keep the files. The device may be short of space, or this may be a private window.',
};

/** A tiny module using one SIMD instruction: older browsers cannot run it, and cannot run the voice. */
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

const everyFile = () => [...VOICE_FILES, ...Object.values(engineFiles())];

/**
 * Where the program that runs the model is kept. An update of the app can bring
 * a new one: then it is read from the app itself this time, and kept for next time.
 */
async function engineAddresses(): Promise<Record<string, string>> {
  const files = Object.entries(engineFiles());
  if (!(await haveFiles(files.map(([, file]) => file)))) {
    void downloadFiles(everyFile(), new AbortController().signal, () => undefined)
      .then(() => keepOnly(everyFile()))
      .catch(() => undefined);
    return {};
  }
  return Object.fromEntries(await Promise.all(files.map(async ([name, file]) => [name, await openFile(file, 'application/wasm')])));
}

const browserParts: NaturalParts = {
  supported() {
    try {
      return typeof window !== 'undefined' && window.isSecureContext && 'caches' in window && 'Worker' in window && 'AudioContext' in window && WebAssembly.validate(SIMD);
    } catch {
      return false;
    }
  },
  have: () => haveFiles(VOICE_FILES),
  download(signal, onProgress) {
    const files = everyFile();
    const total = files.reduce((sum, file) => sum + file.bytes, 0);
    return downloadFiles(files, signal, (bytes) => onProgress(bytes / total));
  },
  remove: removeFiles,
  async load() {
    const { PhononTTS } = await import('phonon-tts');
    const [weights, tokenizer, config] = await Promise.all([MODEL_FILES.weights, MODEL_FILES.tokenizer, MODEL_FILES.config].map((file) => openFile(file)));
    const engine = await engineAddresses();
    try {
      return await PhononTTS.load({ lang: 'en', cache: false, voices: [], ...engine, model: { weights: { q8: weights }, tokenizer, config } });
    } finally {
      for (const url of [weights, tokenizer, config, ...Object.values(engine)]) URL.revokeObjectURL(url);
    }
  },
  voiceUrl: (id) => openFile(voiceFile(NATURAL_VOICES.find((voice) => voice.id === id) ?? NATURAL_VOICES[0])),
  createContext() {
    try {
      // The voice's own rate, so the pieces join without being converted one by one.
      return new AudioContext({ sampleRate: 24000 });
    } catch {
      return new AudioContext();
    }
  },
  spareContext: soundContext,
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function isSilent(pcm: Float32Array): boolean {
  for (const sample of pcm) if (sample > SILENCE || sample < -SILENCE) return false;
  return true;
}

/**
 * On an iPhone, sound made this way is silenced by the ring/silent switch
 * unless the page says it is the point of the page. Someone's voice is.
 */
function claimSound(on: boolean): void {
  const session = typeof navigator === 'undefined' ? undefined : (navigator as { audioSession?: { type: string } }).audioSession;
  if (!session) return;
  try {
    session.type = on ? 'playback' : 'auto';
  } catch {
    // Then the switch decides.
  }
}

export class NaturalSpeech {
  private snapshot: NaturalSnapshot = { status: 'checking', progress: 0, problem: '', pace: 0 };
  private readonly listeners = new Set<() => void>();
  private engine: Engine | null = null;
  private starting: Promise<boolean> | null = null;
  private readonly added = new Map<string, Promise<void>>();
  private download: AbortController | null = null;
  private context: AudioContext | null = null;
  private failures = 0;
  private stopWarmUp: (() => void) | null = null;
  private readonly recent = new Map<string, Float32Array[]>();
  /** Whichever sentence is being heard now. */
  private heard: object | null = null;

  constructor(private readonly parts: NaturalParts = browserParts) {}

  get current(): NaturalSnapshot {
    return this.snapshot;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  private set(change: Partial<NaturalSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...change };
    for (const listener of this.listeners) listener();
  }

  /** The files are here, so its voices can be chosen. */
  get available(): boolean {
    return ['saved', 'loading', 'ready'].includes(this.snapshot.status);
  }

  /** Find out whether it has been downloaded. */
  async check(): Promise<boolean> {
    if (this.snapshot.status !== 'checking') return this.available;
    if (!this.parts.supported()) {
      this.set({ status: 'unsupported' });
      return false;
    }
    const here = await this.parts.have();
    if (this.snapshot.status === 'checking') this.set({ status: here ? 'saved' : 'absent' });
    return this.available;
  }

  /** Download everything. Resolves to whether it is now here. */
  async install(): Promise<boolean> {
    if (this.download || !(['absent', 'broken'] as NaturalStatus[]).includes(this.snapshot.status)) return this.available;
    const download = new AbortController();
    this.download = download;
    this.failures = 0;
    this.set({ status: 'downloading', progress: 0, problem: '' });
    try {
      let shown = 0;
      await this.parts.download(download.signal, (part) => {
        const progress = Math.min(1, part);
        // Every piece that arrives would redraw the page hundreds of times.
        if (Math.abs(progress - shown) < 0.01 && progress < 1) return;
        shown = progress;
        this.set({ progress });
      });
      this.set({ status: 'saved', progress: 1 });
      return true;
    } catch (error) {
      const kind = error instanceof DownloadError ? error.kind : 'offline';
      this.set({ status: 'absent', problem: download.signal.aborted ? '' : PROBLEMS[kind] });
      return false;
    } finally {
      this.download = null;
    }
  }

  cancelInstall(): void {
    this.download?.abort();
  }

  /** Delete the files and free the memory. */
  async remove(): Promise<void> {
    this.unload();
    this.recent.clear();
    await this.parts.remove().catch(() => undefined);
    this.set({ status: 'absent', progress: 0, problem: '', pace: 0 });
  }

  private unload(): void {
    this.stopWarmUp?.();
    this.engine?.dispose();
    this.engine = null;
    this.added.clear();
  }

  /** Get it ready to speak, ahead of time. Resolves to whether it is. */
  start(voice: string): Promise<boolean> {
    this.starting ??= this.load(voice).finally(() => (this.starting = null));
    return this.starting;
  }

  private async load(voice: string): Promise<boolean> {
    if (this.engine) return true;
    if (!(await this.check())) return false;
    this.set({ status: 'loading' });
    let engine: Engine | null = null;
    try {
      engine = await this.parts.load();
      // Removed while it was starting.
      if (this.snapshot.status !== 'loading') {
        engine.dispose();
        return false;
      }
      this.engine = engine;
      await this.useVoice(engine, voice);
      this.set({ status: 'ready', problem: '' });
      void this.warmUp(engine, voice);
      return true;
    } catch (error) {
      console.warn('The natural voice did not start.', error);
      this.unload();
      if (this.snapshot.status === 'loading') this.failed();
      return false;
    }
  }

  /** It let someone down. Try again from the start, but not for ever. */
  private failed(): void {
    // Removed in the meantime: there is nothing to try again.
    if (!this.available) return;
    this.failures++;
    this.unload();
    if (this.failures < MAX_FAILURES) this.set({ status: 'saved' });
    else this.set({ status: 'broken', problem: 'The natural voice keeps stopping on this device, so the device’s own voice is being used.' });
  }

  private useVoice(engine: Engine, voice: string): Promise<void> {
    let ready = this.added.get(voice);
    if (!ready) {
      ready = this.parts.voiceUrl(voice).then((url) => engine.addVoice(voice, url).finally(() => URL.revokeObjectURL(url)));
      this.added.set(voice, ready);
      ready.catch(() => this.added.delete(voice));
    }
    return ready;
  }

  /** The first sentence is the slowest, and says how fast this device is. Say one to nobody. */
  private async warmUp(engine: Engine, voice: string): Promise<void> {
    const stream = engine.stream('Hello there.', { voice });
    this.stopWarmUp = () => stream.cancel();
    try {
      await this.measure(stream, engine.sampleRate, () => undefined);
    } catch {
      // The first real sentence will find out.
    } finally {
      this.stopWarmUp = null;
    }
  }

  /** Pass on each piece of sound as it is made, timing how fast they come. */
  private async measure(stream: AsyncIterable<Float32Array>, sampleRate: number, onPiece: (pcm: Float32Array) => void): Promise<void> {
    const pieces = stream[Symbol.asyncIterator]();
    let first = 0;
    let made = 0;
    for (;;) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stuck = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('no sound was made')), STUCK_MS);
      });
      const next = await Promise.race([pieces.next(), stuck]).finally(() => clearTimeout(timer));
      if (next.done) break;
      const now = performance.now();
      if (first) made += next.value.length / sampleRate;
      else first = now;
      // A third of a second of speech is enough to judge by.
      if (made >= 0.32 && now > first) {
        const pace = made / ((now - first) / 1000);
        this.snapshot = { ...this.snapshot, pace };
      }
      onPiece(next.value);
    }
    this.set({});
  }

  /** Call from a real touch or key press: a browser allows no sound before one. */
  unlock(): void {
    if (this.available || this.download) void this.sound();
  }

  /** The way out to the loudspeaker, if the browser allows it yet. */
  private async sound(): Promise<AudioContext | null> {
    try {
      if (!this.context || this.context.state === 'closed') this.context = this.parts.createContext();
      const context = this.context;
      if (context.state !== 'running') await Promise.race([context.resume().catch(() => undefined), sleep(700)]);
      if ((context.state as string) === 'running') return context;
      const spare = this.parts.spareContext();
      return spare?.state === 'running' ? spare : null;
    } catch {
      return null;
    }
  }

  /** Say something. `stop` cuts it short. */
  say(text: string, options: SayOptions): { done: Promise<SayResult>; stop(): void } {
    let stopped = false;
    let halt: () => void = () => undefined;
    const interrupted = new Promise<'stopped'>((resolve) => {
      halt = () => resolve('stopped');
    });
    const me = {};
    /** One sentence replaces another at once, and the last one's tidying up must not touch the new one. */
    const release = () => {
      if (this.heard !== me) return;
      this.heard = null;
      claimSound(false);
    };
    const claim = () => {
      this.heard = me;
      claimSound(true);
    };
    const cleanUp: (() => void)[] = [release];
    const work = this.perform(text, options, claim, () => stopped, cleanUp).catch((error): SayResult => {
      if (!stopped) console.warn('The natural voice failed.', error);
      return 'failed';
    });
    const done = Promise.race([work, interrupted]).then((result) => {
      if (result === 'failed') for (const task of cleanUp) task();
      else release();
      return result;
    });
    return {
      done,
      stop: () => {
        if (stopped) return;
        stopped = true;
        for (const task of cleanUp) task();
        halt();
      },
    };
  }

  private async perform(text: string, options: SayOptions, claim: () => void, isStopped: () => boolean, cleanUp: (() => void)[]): Promise<SayResult> {
    const { voice } = options;
    const sounding = this.sound();
    if (!this.engine) {
      const ready = await Promise.race([this.start(voice), sleep(options.patienceMs).then(() => false)]);
      if (!ready) return 'failed';
    }
    const engine = this.engine;
    const context = await sounding;
    if (isStopped()) return 'stopped';
    if (!engine || !context) return 'failed';

    claim();
    const playback = new Playback(context, engine.sampleRate, options.volume);
    cleanUp.push(() => playback.stop());
    const shaper = new VoiceShaper(options.rate, options.pitch);
    const key = `${voice}|${text}`;
    const known = this.recent.get(key);

    if (known) {
      for (const pcm of known) playback.add(shaper.push(pcm));
    } else {
      let spoke = false;
      try {
        spoke = await this.generate(engine, text, options, isStopped, cleanUp, key, (pcm) => playback.add(shaper.push(pcm)));
      } catch (error) {
        if (!isStopped()) this.failed();
        throw error;
      }
      if (isStopped()) return 'stopped';
      this.failures = 0;
      // Nothing in it that this voice can say. Perhaps the device's can.
      if (!spoke) return 'failed';
    }
    playback.add(shaper.flush());

    // Wait until it has been heard. If the clock stops (a phone call comes in), it has not been.
    const deadline = Date.now() + playback.left * 1000 + 1500;
    while (playback.left > 0) {
      if (isStopped()) return 'stopped';
      if (Date.now() > deadline) return 'failed';
      await sleep(Math.min(200, playback.left * 1000 + 5));
    }
    return 'said';
  }

  private async generate(
    engine: Engine,
    text: string,
    options: SayOptions,
    isStopped: () => boolean,
    cleanUp: (() => void)[],
    key: string,
    play: (pcm: Float32Array) => void,
  ): Promise<boolean> {
    this.stopWarmUp?.();
    await this.useVoice(engine, options.voice);
    if (isStopped()) return false;
    const stream = engine.stream(forModel(text), { voice: options.voice });
    cleanUp.push(() => stream.cancel());

    const all: Float32Array[] = [];
    /** Made but not passed on: waiting for enough to start, or silence that may turn out to be the end. */
    let held: Float32Array[] = [];
    let begun = false;
    let seconds = 0;
    const expected = expectedSeconds(text);
    // The first few pieces can come faster than the rest. Go by the last sentence too, and leave some room.
    const before = this.snapshot.pace || 1;
    const pace = () => Math.min(before, this.snapshot.pace || 1) * CAUTION;
    const release = () => {
      for (const pcm of held) {
        play(pcm);
        all.push(pcm);
      }
      held = [];
    };
    await this.measure(stream, engine.sampleRate, (pcm) => {
      if (isStopped()) return;
      held.push(pcm);
      seconds += pcm.length / engine.sampleRate;
      // The voice ends on half a second of silence. Hold it back: nobody should wait through that.
      if (isSilent(pcm)) return;
      // It begins with a little too, which would only make the answer later.
      if (all.length === 0) while (isSilent(held[0])) held.shift();
      begun ||= mayStart(seconds / options.rate, expected / options.rate, pace() / options.rate);
      if (begun) release();
    });
    if (isStopped()) return false;
    // Everything up to the last sound, and a moment after it.
    let last = held.length - 1;
    while (last >= 0 && isSilent(held[last])) last--;
    held = held.slice(0, last + 2);
    release();
    if (!all.some((pcm) => !isSilent(pcm))) return false;

    this.recent.set(key, all);
    if (this.recent.size > REMEMBERED) this.recent.delete(this.recent.keys().next().value!);
    return true;
  }
}

/** The one natural voice for the whole app. */
export const natural = new NaturalSpeech();
