import type { NaturalFile } from './naturalVoices';

/**
 * Getting the natural voice's files and keeping them in this browser.
 *
 * One at a time, and each is kept as soon as it arrives, so a download that is
 * stopped or cut off carries on from the last whole file next time.
 */

const STORE = 'natural-voice-v1';
/** Waits before trying again. Hugging Face turns requests away for a moment when many come from one address. */
const RETRY_MS = [2000, 6000, 15000];

export class DownloadError extends Error {
  constructor(readonly kind: 'offline' | 'busy' | 'damaged' | 'space') {
    super(kind);
  }
}

export const fileUrl = (file: NaturalFile): string => new URL(file.url, document.baseURI).href;

const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal.addEventListener('abort', stop, { once: true });
  });

/** Whether every one of these files is kept here. */
export async function haveFiles(files: NaturalFile[]): Promise<boolean> {
  try {
    if (!(await caches.has(STORE))) return false;
    const store = await caches.open(STORE);
    const found = await Promise.all(files.map((file) => store.match(fileUrl(file))));
    return found.every(Boolean);
  } catch {
    return false;
  }
}

async function keptFile(file: NaturalFile): Promise<Response> {
  const store = await caches.open(STORE);
  const saved = await store.match(fileUrl(file));
  if (!saved) throw new DownloadError('damaged');
  return saved;
}

/** A kept file, as an address the voice engine can read. The caller lets go of it with `URL.revokeObjectURL`. */
export async function openFile(file: NaturalFile, type = 'application/octet-stream'): Promise<string> {
  return URL.createObjectURL(new Blob([await (await keptFile(file)).blob()], { type }));
}

/** What is in a kept file. For the small ones. */
export const readFile = async (file: NaturalFile): Promise<ArrayBuffer> => (await keptFile(file)).arrayBuffer();

/** Let go of anything kept that is not one of these: what an older version of the app used. */
export async function keepOnly(files: NaturalFile[]): Promise<void> {
  const store = await caches.open(STORE);
  const wanted = new Set(files.map(fileUrl));
  await Promise.all((await store.keys()).filter((request) => !wanted.has(request.url)).map((request) => store.delete(request)));
}

export async function removeFiles(): Promise<void> {
  await caches.delete(STORE);
}

async function fetchOnce(file: NaturalFile, signal: AbortSignal, onBytes: (loaded: number) => void): Promise<Blob> {
  // Not from the browser's own cache: the file is kept in ours, and one copy is enough.
  const response = await fetch(fileUrl(file), { signal, cache: 'no-store' });
  if (response.status === 429 || response.status >= 500) throw new DownloadError('busy');
  if (!response.ok) throw new DownloadError('damaged');
  const parts: BlobPart[] = [];
  let loaded = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      loaded += value.byteLength;
      onBytes(loaded);
    }
  } else {
    parts.push(await response.blob());
  }
  const blob = new Blob(parts);
  // Sign-in pages of public Wi-Fi, and servers' apologies, arrive looking like success.
  if (blob.size !== file.bytes) throw new DownloadError('damaged');
  return blob;
}

async function fetchFile(file: NaturalFile, signal: AbortSignal, onBytes: (loaded: number) => void, retryMs: number[]): Promise<Blob> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetchOnce(file, signal, onBytes);
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      const problem = error instanceof DownloadError ? error : new DownloadError('offline');
      if (attempt >= retryMs.length) throw problem;
      onBytes(0);
      await wait(retryMs[attempt], signal);
    }
  }
}

/** Get whatever is not kept yet. `onProgress` is told how many bytes of the whole are here. */
export async function downloadFiles(files: NaturalFile[], signal: AbortSignal, onProgress: (bytes: number) => void, retryMs = RETRY_MS): Promise<void> {
  const store = await caches.open(STORE).catch(() => {
    throw new DownloadError('space');
  });
  let before = 0;
  for (const file of files) {
    if (!(await store.match(fileUrl(file)))) {
      const blob = await fetchFile(file, signal, (loaded) => onProgress(before + loaded), retryMs);
      signal.throwIfAborted();
      try {
        await store.put(fileUrl(file), new Response(blob, { headers: { 'content-length': String(blob.size) } }));
      } catch {
        throw new DownloadError('space');
      }
    }
    before += file.bytes;
    onProgress(before);
  }
}
