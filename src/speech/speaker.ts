import { natural, type SayOptions, type SayResult } from './natural';
import { naturalVoice } from './naturalVoices';
import { applyPronunciations, chooseVoice, type Pronunciation } from './voices';

/**
 * Speaking aloud: with a natural voice if one was downloaded and chosen, and
 * otherwise, or if that fails, with the browser's built-in speech.
 *
 * The browser API is simple but has sharp edges on phones, and every one of
 * them would silence someone mid-conversation if left alone:
 *  - Speech must first be started by a real touch or key press (`unlock`).
 *  - Voices arrive some time after the page loads, or never announce themselves.
 *  - Cancelling and speaking in the same instant can drop the new sentence.
 *  - The "finished" event sometimes never arrives, which would leave the app
 *    thinking it is still talking.
 *  - It can fail without a sound: a voice that is no longer installed, an engine
 *    that never starts, a browser that wants a tap first. `speak` tries once
 *    more in another voice, and then says that it failed, so that the app can
 *    show the sentence instead of pretending it was heard.
 */

/** What became of a sentence. */
export type SpeakResult =
  | { outcome: 'said' }
  /** Cut short on purpose, or by something else being said. */
  | { outcome: 'stopped' }
  | { outcome: 'failed'; reason: SpeakFailure };

export type SpeakFailure =
  /** This browser has no speech at all. */
  | 'unsupported'
  /** The browser wants a tap before it will speak. */
  | 'blocked'
  /** The engine reported an error, or never started. */
  | 'engine';

export interface SpeakOptions {
  /** 1 is normal speed. */
  rate: number;
  /** 1 is normal pitch. */
  pitch: number;
  /** 0 to 1. */
  volume: number;
  voiceUri: string;
  /** The device's voice to use when `voiceUri` is a natural voice that cannot speak. */
  backupUri?: string;
  /** How long to wait for a natural voice that is still starting up before using the device's. */
  patienceMs?: number;
  language: string;
  onDeviceVoicesOnly: boolean;
  pronunciations: Pronunciation[];
}

export const DEFAULT_SPEAK_OPTIONS: SpeakOptions = {
  rate: 1,
  pitch: 1,
  volume: 1,
  voiceUri: '',
  language: 'en-US',
  onDeviceVoicesOnly: true,
  pronunciations: [],
};

type Listener = (speaking: boolean) => void;

/** The slice of `window.speechSynthesis` that is used, so tests can stand in for it. */
export interface SynthLike {
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
  resume?(): void;
  getVoices(): SpeechSynthesisVoice[];
  readonly speaking?: boolean;
  readonly pending?: boolean;
  addEventListener?(type: 'voiceschanged', listener: () => void): void;
}

/** The part of the natural voice that is used here. */
export interface NaturalLike {
  readonly available: boolean;
  unlock(): void;
  say(text: string, options: SayOptions): { done: Promise<SayResult>; stop(): void };
}

/** Longer than this without a sound, and a conversation has moved on. */
const PATIENCE_MS = 2500;

/** An engine that has shown no sign of life for this long is not going to speak. */
const START_MS = 1800;
/** The same, when it says the sentence is waiting its turn. */
const START_WAITING_MS = 4500;

export class Speaker {
  private readonly listeners = new Set<Listener>();
  private current: SpeechSynthesisUtterance | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;
  private pending: ReturnType<typeof setTimeout> | null = null;
  private speaking = false;
  /** The browser has let the app speak, so it no longer needs a touch first. */
  private unlocked = false;
  private unlocking = false;
  private startCheck: ReturnType<typeof setInterval> | null = null;
  /** Settles the promise of whatever is being said now. */
  private finish: (() => void) | null = null;
  /** Cuts the natural voice short. */
  private hush: (() => void) | null = null;

  constructor(
    private readonly synth: SynthLike | undefined = typeof window !== 'undefined' ? window.speechSynthesis : undefined,
    private readonly createUtterance: (text: string) => SpeechSynthesisUtterance = (text) => new SpeechSynthesisUtterance(text),
    private readonly natural: NaturalLike | null = null,
  ) {}

  get supported(): boolean {
    return !!this.synth || !!this.natural?.available;
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }

  /** Be told whenever speaking starts or stops. Returns a function that stops listening. */
  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private setSpeaking(value: boolean): void {
    if (this.speaking === value) return;
    this.speaking = value;
    for (const listener of this.listeners) listener(value);
  }

  voices(): SpeechSynthesisVoice[] {
    return this.synth?.getVoices() ?? [];
  }

  /** Resolves once voices are available, or after a short wait if the browser never says. */
  whenVoicesReady(timeoutMs = 2500): Promise<SpeechSynthesisVoice[]> {
    return new Promise((resolve) => {
      const synth = this.synth;
      if (!synth) return resolve([]);
      const existing = synth.getVoices();
      if (existing.length > 0) return resolve(existing);
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        resolve(synth.getVoices());
      };
      synth.addEventListener?.('voiceschanged', finish);
      // Some browsers never fire the event: look again shortly, then give up waiting.
      setTimeout(() => synth.getVoices().length > 0 && finish(), 300);
      setTimeout(finish, timeoutMs);
    });
  }

  /**
   * Call from inside a real touch, click or key press. Phones refuse to speak
   * until speech has been started that way once; after that the app can speak
   * whenever it needs to, including from eye gaze or a face switch.
   *
   * A browser may ignore an attempt without saying so (an iPhone does not count
   * the moment a finger lands, only when it lifts), so this keeps trying on
   * later touches until one is known to have worked.
   */
  unlock(): void {
    this.natural?.unlock();
    if (this.unlocked || this.unlocking || this.speaking || !this.synth) return;
    this.unlocking = true;
    const again = setTimeout(() => (this.unlocking = false), 1000);
    try {
      const silent = this.createUtterance(' ');
      silent.volume = 0;
      const worked = () => {
        this.unlocked = true;
        this.unlocking = false;
        clearTimeout(again);
      };
      silent.onstart = worked;
      silent.onend = worked;
      this.synth.speak(silent);
    } catch {
      // Not being able to pre-warm is not fatal; the first real sentence will try again.
    }
  }

  stop(): void {
    this.clearTimers();
    this.current = null;
    this.hush?.();
    this.hush = null;
    try {
      this.synth?.cancel();
    } catch {
      // ignore
    }
    // Whoever was waiting for the interrupted sentence must not be left waiting forever.
    const finish = this.finish;
    this.finish = null;
    finish?.();
    this.setSpeaking(false);
  }

  /**
   * Say something, replacing anything currently being said. Resolves when it
   * finishes, is interrupted, or turns out not to have been said at all.
   */
  speak(text: string, options: SpeakOptions): Promise<SpeakResult> {
    const synth = this.synth;
    const spoken = applyPronunciations(text, options.pronunciations).trim();
    if (!spoken) return Promise.resolve({ outcome: 'stopped' });
    const voice = this.natural?.available ? naturalVoice(options.voiceUri) : undefined;
    if (!synth && !voice) return Promise.resolve({ outcome: 'failed', reason: 'unsupported' });
    this.stop();

    return new Promise((resolve) => {
      let settled = false;
      const settle = (result: SpeakResult) => {
        if (settled) return;
        settled = true;
        if (this.finish === interrupted) {
          // Still the sentence in hand (not replaced by another): tidy up after it.
          this.finish = null;
          this.clearTimers();
          this.current = null;
          this.hush = null;
          this.setSpeaking(false);
        }
        resolve(result);
      };
      const interrupted = () => settle({ outcome: 'stopped' });
      this.finish = interrupted;
      this.setSpeaking(true);
      const withDevice = () => {
        if (synth) this.attempt(synth, spoken, options, null, settle);
        else settle({ outcome: 'failed', reason: 'engine' });
      };
      if (!voice || !this.natural) {
        withDevice();
        return;
      }
      const saying = this.natural.say(spoken, { voice: voice.id, rate: options.rate, pitch: options.pitch, volume: options.volume, patienceMs: options.patienceMs ?? PATIENCE_MS });
      this.hush = () => saying.stop();
      void saying.done.then((result) => {
        // Something else is being said by now.
        if (settled || this.finish !== interrupted) return;
        this.hush = null;
        if (result === 'failed') withDevice();
        else settle({ outcome: result });
      });
    });
  }

  private clearTimers(): void {
    if (this.pending) clearTimeout(this.pending);
    if (this.watchdog) clearTimeout(this.watchdog);
    if (this.startCheck) clearInterval(this.startCheck);
    this.pending = null;
    this.watchdog = null;
    this.startCheck = null;
  }

  /** @param failedVoice the voice that did not work, on the second try. */
  private attempt(synth: SynthLike, spoken: string, options: SpeakOptions, failedVoice: { uri: string } | null, settle: (result: SpeakResult) => void): void {
    this.clearTimers();
    const utterance = this.createUtterance(spoken);
    utterance.rate = Math.max(0.3, Math.min(2, options.rate));
    utterance.pitch = Math.max(0.3, Math.min(2, options.pitch));
    utterance.volume = Math.max(0, Math.min(1, options.volume));
    utterance.lang = options.language;
    let voices = synth.getVoices();
    if (failedVoice) {
      // Never swap to an online voice behind the back of someone who asked for this device only: that would
      // send the sentence to the browser's maker. With no other allowed, the same one gets a second chance.
      const others = voices.filter((voice) => voice.voiceURI !== failedVoice.uri && (!options.onDeviceVoicesOnly || voice.localService));
      if (others.length > 0) voices = others;
    }
    const voice = chooseVoice(voices, naturalVoice(options.voiceUri) ? (options.backupUri ?? '') : options.voiceUri, options.language, options.onDeviceVoicesOnly);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }

    /** Something has been heard from the engine about this sentence. */
    let alive = false;
    const mine = () => this.current === utterance;
    const failed = (reason: SpeakFailure) => {
      if (!mine()) return;
      // Another voice will not help a browser that is waiting for a tap.
      if (failedVoice || reason === 'blocked') {
        settle({ outcome: 'failed', reason });
        return;
      }
      this.current = null;
      try {
        synth.cancel();
      } catch {
        // ignore
      }
      this.attempt(synth, spoken, options, { uri: voice?.voiceURI ?? '' }, settle);
    };
    utterance.onstart = () => {
      alive = true;
      this.unlocked = true;
    };
    utterance.onend = () => mine() && settle({ outcome: 'said' });
    utterance.onerror = (event) => {
      if (!mine()) return;
      const error = (event as SpeechSynthesisErrorEvent | undefined)?.error;
      if (error === 'canceled' || error === 'interrupted') settle({ outcome: 'stopped' });
      else failed(error === 'not-allowed' ? 'blocked' : 'engine');
    };

    // Keep a reference: some browsers drop the utterance, and its events, if nothing holds it.
    this.current = utterance;

    // Speaking in the same instant as cancelling can swallow the new sentence.
    this.pending = setTimeout(() => {
      this.pending = null;
      if (!mine()) return;
      try {
        synth.resume?.();
        synth.speak(utterance);
      } catch {
        failed('engine');
        return;
      }

      // Did anything happen? A browser that ignores the request sends no event at all.
      const asked = Date.now();
      let seen = false;
      this.startCheck = setInterval(() => {
        seen ||= alive || !!synth.speaking;
        const waited = Date.now() - asked;
        // An engine that does not say whether it is speaking gets the benefit of the doubt.
        const silent = synth.speaking === false && waited >= (synth.pending ? START_WAITING_MS : START_MS);
        if (!seen && !silent) return;
        if (this.startCheck) clearInterval(this.startCheck);
        this.startCheck = null;
        if (!seen) failed('engine');
      }, 150);

      // In case "finished" never arrives: allow generous time for the length, then move on.
      const expected = 2500 + (spoken.length * 110) / Math.max(0.3, options.rate);
      this.watchdog = setTimeout(() => {
        // Not one event in all that time, and still claiming to be busy: the engine is stuck.
        if (!alive && synth.speaking) failed('engine');
        else settle({ outcome: 'said' });
      }, expected);
    }, 40);
  }
}

/** One speaker for the whole app. */
export const speaker = new Speaker(undefined, undefined, natural);
