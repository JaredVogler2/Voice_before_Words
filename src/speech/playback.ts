/**
 * Playing speech while it is still being made.
 *
 * Each piece is lined up to start exactly where the one before it ends. If a
 * piece is late the voice pauses and carries on; it never skips words.
 */

/** Between asking to play and hearing it: enough for the browser to be ready. */
const LEAD_S = 0.03;
/** The voice arrives in pieces this long. */
const PIECE_S = 0.08;

export class Playback {
  private readonly gain: GainNode;
  private readonly sources = new Set<AudioBufferSourceNode>();
  /** When what is lined up so far will have finished, on the audio clock. */
  private until = 0;

  constructor(
    private readonly context: AudioContext,
    private readonly sampleRate: number,
    volume: number,
  ) {
    this.gain = context.createGain();
    this.gain.gain.value = Math.max(0, Math.min(1, volume));
    this.gain.connect(context.destination);
  }

  add(samples: Float32Array): void {
    if (samples.length === 0) return;
    const buffer = this.context.createBuffer(1, samples.length, this.sampleRate);
    buffer.getChannelData(0).set(samples);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gain);
    source.onended = () => this.sources.delete(source);
    this.sources.add(source);
    const at = Math.max(this.until, this.context.currentTime + LEAD_S);
    source.start(at);
    this.until = at + buffer.duration;
  }

  /** Seconds of sound still to be heard. */
  get left(): number {
    return Math.max(0, this.until - this.context.currentTime);
  }

  stop(): void {
    try {
      // Cutting a wave off in the middle clicks, so let it fall away over a hundredth of a second.
      this.gain.gain.setTargetAtTime(0, this.context.currentTime, 0.004);
      for (const source of this.sources) source.stop(this.context.currentTime + 0.03);
    } catch {
      this.gain.disconnect();
    }
    this.sources.clear();
    this.until = 0;
  }
}

/**
 * Whether enough of a sentence is ready to start saying it without having to
 * stop part-way for the rest.
 *
 * @param ready seconds made so far
 * @param expected seconds the whole sentence will probably last
 * @param pace seconds of speech this device makes each second
 */
export function mayStart(ready: number, expected: number, pace: number): boolean {
  if (ready <= 0) return false;
  const rest = Math.max(0, expected - ready);
  // The last piece takes as long to make as any other, however short it turns out.
  const time = (rest + PIECE_S) / Math.max(0.05, pace);
  return rest === 0 || time + 0.03 <= ready + rest;
}

/** Roughly how long a sentence takes to say at normal speed. Better too long than too short. */
export const expectedSeconds = (text: string): number => 0.6 + text.length * 0.065;
