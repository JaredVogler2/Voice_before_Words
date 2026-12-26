/**
 * Changing how fast and how high a voice is, on sound that arrives in pieces.
 *
 * Playing sound faster also makes it higher, like a sped-up tape. To change
 * one without the other, the sound is first made longer or shorter at the same
 * pitch (by overlapping short slices where they fit together best, a method
 * called WSOLA), and then played back faster or slower to move the pitch.
 */

/** One slice is 40 ms and overlaps the next by half: long enough for a deep voice, short enough not to echo. */
const SLICE = 960;
const HOP = SLICE / 2;
/** How far to look, either way, for the place where two slices fit best. */
const SEARCH = 240;

const EMPTY = new Float32Array(0);

const FADE = Float32Array.from({ length: HOP }, (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / HOP));

function join(a: Float32Array, b: Float32Array): Float32Array {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const out = new Float32Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** Makes sound `tempo` times as fast without changing its pitch. */
class Stretch {
  private input: Float32Array = EMPTY;
  /** How much of the sound before `input` has been let go of. */
  private dropped = 0;
  /** Where the next slice would ideally start. */
  private wanted = 0;
  /** Where the last slice carries on: the next one should look like this. */
  private follow = -1;

  constructor(private readonly tempo: number) {}

  push(pcm: Float32Array): Float32Array {
    this.input = join(this.input, pcm);
    const out: Float32Array[] = [];
    for (;;) {
      const at = Math.round(this.wanted) - this.dropped;
      if (Math.max(at + SEARCH, this.follow - this.dropped) + SLICE > this.input.length) break;
      out.push(this.slice(at));
    }
    this.trim();
    return out.reduce(join, EMPTY);
  }

  /** The end of the sound: whatever is left, joined on. */
  flush(): Float32Array {
    const out = this.push(new Float32Array(SLICE + SEARCH * 2));
    this.input = EMPTY;
    return out;
  }

  private slice(at: number): Float32Array {
    const input = this.input;
    const out = new Float32Array(HOP);
    if (this.follow < 0) {
      // The very first: nothing to join on to.
      out.set(input.subarray(0, HOP));
      this.follow = this.dropped + HOP;
    } else {
      const follow = this.follow - this.dropped;
      const start = this.bestFit(at, follow);
      for (let i = 0; i < HOP; i++) out[i] = input[follow + i] * (1 - FADE[i]) + input[start + i] * FADE[i];
      this.follow = this.dropped + start + HOP;
    }
    this.wanted += HOP * this.tempo;
    return out;
  }

  private bestFit(at: number, follow: number): number {
    const input = this.input;
    let best = Math.max(0, at);
    let bestScore = -Infinity;
    for (let start = Math.max(0, at - SEARCH); start <= at + SEARCH; start += 2) {
      let match = 0;
      let energy = 1e-6;
      for (let i = 0; i < HOP; i += 4) {
        match += input[start + i] * input[follow + i];
        energy += input[start + i] * input[start + i];
      }
      const score = match / Math.sqrt(energy);
      if (score > bestScore) {
        bestScore = score;
        best = start;
      }
    }
    return best;
  }

  private trim(): void {
    const keepFrom = Math.min(Math.round(this.wanted) - SEARCH, this.follow < 0 ? 0 : this.follow) - this.dropped;
    if (keepFrom < SLICE * 4) return;
    this.input = this.input.slice(keepFrom);
    this.dropped += keepFrom;
  }
}

/** Plays through sound `ratio` times as fast, pitch and all, keeping its place between pieces. */
class Resample {
  private tail: Float32Array = EMPTY;
  private at = 0;

  constructor(private readonly ratio: number) {}

  push(pcm: Float32Array): Float32Array {
    const input = join(this.tail, pcm);
    const count = Math.max(0, Math.ceil((input.length - 1 - this.at) / this.ratio));
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const position = this.at + i * this.ratio;
      const whole = Math.floor(position);
      out[i] = input[whole] + (input[whole + 1] - input[whole]) * (position - whole);
    }
    const next = this.at + count * this.ratio;
    const used = Math.min(Math.floor(next), input.length);
    this.tail = input.slice(used);
    this.at = next - used;
    return out;
  }
}

/** Speed and pitch together. At 1 and 1 the sound passes through untouched. */
export class VoiceShaper {
  private readonly stretch: Stretch | null;
  private readonly resample: Resample | null;

  constructor(rate: number, pitch: number) {
    const tempo = rate / pitch;
    this.stretch = Math.abs(tempo - 1) < 0.01 ? null : new Stretch(tempo);
    this.resample = Math.abs(pitch - 1) < 0.01 ? null : new Resample(pitch);
  }

  push(pcm: Float32Array): Float32Array {
    const stretched = this.stretch ? this.stretch.push(pcm) : pcm;
    return this.resample ? this.resample.push(stretched) : stretched;
  }

  flush(): Float32Array {
    const rest = this.stretch?.flush() ?? EMPTY;
    return this.resample ? this.resample.push(rest) : rest;
  }
}
