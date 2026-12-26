import single from 'phonon-tts/wasm/phonon_tts_bg.wasm?url';
import singleBasic from 'phonon-tts/wasm/phonon_tts_simd_bg.wasm?url';
import threads from 'phonon-tts/wasm-threads/phonon_tts_bg.wasm?url';
import threadsBasic from 'phonon-tts/wasm-threads/phonon_tts_simd_bg.wasm?url';
import type { NaturalFile } from './naturalVoices';

/**
 * The program that runs the voice model comes in four builds: for one
 * processor core or several, and for browsers with or without some newer
 * instructions. Only the ones this browser would use are downloaded, and they
 * are kept with the voices, so that it all still works without a connection.
 */

/** A tiny module using one of the newer instructions. Safari, and so every browser on an iPhone or iPad, says no to it. */
const RELAXED_SIMD = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 61, 1, 59, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 12, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 253, 133, 2, 11,
]);

const newer = (): boolean => {
  try {
    return WebAssembly.validate(RELAXED_SIMD);
  } catch {
    return false;
  }
};

/** Checked after downloading, so they must change when `phonon-tts` does. A test says so if they do not. */
export const BYTES = { single: 5_459_837, singleBasic: 5_442_878, threads: 5_492_707, threadsBasic: 5_473_270 };

/** The option each build is handed over as, and its file. */
export function engineFiles(): Partial<Record<'wasmUrl' | 'simdWasmUrl' | 'threadsWasmUrl' | 'threadsSimdWasmUrl', NaturalFile>> {
  // The single-core build is always kept: it is what is left if starting several fails.
  const several = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
  return newer()
    ? { wasmUrl: { url: single, bytes: BYTES.single }, ...(several ? { threadsWasmUrl: { url: threads, bytes: BYTES.threads } } : {}) }
    : { simdWasmUrl: { url: singleBasic, bytes: BYTES.singleBasic }, ...(several ? { threadsSimdWasmUrl: { url: threadsBasic, bytes: BYTES.threadsBasic } } : {}) };
}
