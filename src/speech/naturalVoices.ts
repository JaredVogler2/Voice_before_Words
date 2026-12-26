/**
 * The natural voices that can be downloaded: Phonon 31M, by Gradium (Apache 2.0).
 *
 * The voices themselves are small and come with the app (`public/natural/`).
 * The model that speaks them is large, so it is fetched from Hugging Face, once,
 * when someone asks for it. The address names an exact revision, so what is
 * downloaded is what was tested.
 */

export interface NaturalFile {
  /** Relative to the app, unless it is a full address. */
  url: string;
  bytes: number;
}

export const MODEL_FILES = {
  weights: {
    url: 'https://huggingface.co/gradium/phonon-31m-en/resolve/92741c5b07d085ff840e26fea8ce43110b87852f/model.q8.gguf',
    bytes: 64_512_352,
  },
  tokenizer: { url: 'natural/tokenizer.json', bytes: 277_967 },
  config: { url: 'natural/config.json', bytes: 4_634 },
} satisfies Record<string, NaturalFile>;

export interface NaturalVoice {
  id: string;
  name: string;
  who: string;
  lang: 'en-US' | 'en-GB';
}

/** How many of the list are shown before "Show all". */
export const FIRST_VOICES = 11;

export const NATURAL_VOICES: NaturalVoice[] = [
  { id: 'harper', name: 'Harper', who: 'Woman', lang: 'en-US' },
  { id: 'easton', name: 'Easton', who: 'Young man', lang: 'en-US' },
  { id: 'hadley', name: 'Hadley', who: 'Middle-aged woman', lang: 'en-US' },
  { id: 'trevor', name: 'Trevor', who: 'Middle-aged man', lang: 'en-US' },
  { id: 'zoey', name: 'Zoey', who: 'Woman', lang: 'en-US' },
  { id: 'miles', name: 'Miles', who: 'Young man', lang: 'en-US' },
  { id: 'everly', name: 'Everly', who: 'Middle-aged woman', lang: 'en-US' },
  { id: 'imogen', name: 'Imogen', who: 'Woman', lang: 'en-GB' },
  { id: 'toby', name: 'Toby', who: 'Man', lang: 'en-GB' },
  { id: 'hugh', name: 'Hugh', who: 'Middle-aged man', lang: 'en-GB' },
  { id: 'fennick', name: 'Fennick', who: 'Child, about ten', lang: 'en-GB' },
  { id: 'brooklyn', name: 'Brooklyn', who: 'Young woman', lang: 'en-US' },
  { id: 'delia', name: 'Delia', who: 'Middle-aged woman', lang: 'en-US' },
  { id: 'juniper', name: 'Juniper', who: 'Young woman', lang: 'en-US' },
  { id: 'marlowe', name: 'Marlowe', who: 'Young woman', lang: 'en-US' },
  { id: 'micah', name: 'Micah', who: 'Young man', lang: 'en-US' },
  { id: 'preston', name: 'Preston', who: 'Middle-aged man', lang: 'en-US' },
  { id: 'russell', name: 'Russell', who: 'Man', lang: 'en-US' },
  { id: 'sterling', name: 'Sterling', who: 'Middle-aged man', lang: 'en-US' },
  { id: 'alfie', name: 'Alfie', who: 'Young man', lang: 'en-GB' },
  { id: 'bryony', name: 'Bryony', who: 'Middle-aged woman', lang: 'en-GB' },
  { id: 'edwin', name: 'Edwin', who: 'Middle-aged man', lang: 'en-GB' },
  { id: 'elodie-rose', name: 'Elodie-Rose', who: 'Young woman', lang: 'en-GB' },
  { id: 'freya', name: 'Freya', who: 'Young woman', lang: 'en-GB' },
  { id: 'lottie', name: 'Lottie', who: 'Young woman', lang: 'en-GB' },
  { id: 'maeve', name: 'Maeve', who: 'Woman', lang: 'en-GB' },
  { id: 'pippa', name: 'Pippa', who: 'Woman', lang: 'en-GB' },
  { id: 'reuben', name: 'Reuben', who: 'Middle-aged man', lang: 'en-GB' },
  { id: 'spencer', name: 'Spencer', who: 'Middle-aged man', lang: 'en-GB' },
  { id: 'teddy', name: 'Teddy', who: 'Young man', lang: 'en-GB' },
  { id: 'tilly', name: 'Tilly', who: 'Middle-aged woman', lang: 'en-GB' },
];

/** What a voice from this list is called in the settings, so it cannot be confused with one of the device's. */
const PREFIX = 'natural:';

export const naturalUri = (id: string): string => `${PREFIX}${id}`;

export function isNaturalUri(uri: string): boolean {
  return uri.startsWith(PREFIX);
}

export function naturalVoice(uri: string): NaturalVoice | undefined {
  return isNaturalUri(uri) ? NATURAL_VOICES.find((voice) => naturalUri(voice.id) === uri) : undefined;
}

const VOICE_BYTES = 256_136;
export const voiceFile = (voice: NaturalVoice): NaturalFile => ({ url: `natural/voices/${voice.id}.safetensors`, bytes: VOICE_BYTES });

/** What it cannot do without: the model, and every voice, so that changing voice needs no connection later. */
export const VOICE_FILES: NaturalFile[] = [...Object.values(MODEL_FILES), ...NATURAL_VOICES.map(voiceFile)];

/** What the download comes to, as told to the person: the files above and the program that runs them. */
export const DOWNLOAD_MB = 80;

/**
 * Said entirely on their own, these get a stray sound on the end ("cold" comes
 * out as "coldoon"), in most of the voices. Asked for with an exclamation mark
 * they do not, or much less. It also makes a voice livelier, so it is kept to
 * these. Found by having every word on the boards spoken and written down again
 * by a speech recogniser.
 */
const STRAY_ENDING = new Set(['art', 'cold', 'dry', 'hot', 'mall', 'mine', 'miss', 'off', 'old', 'pig', 'salt', 'wash', 'wind']);

/** How to put a message to the model so that it comes out as written. */
export function forModel(text: string): string {
  const word = text.replace(/[.\s]+$/, '');
  return STRAY_ENDING.has(word.toLowerCase()) ? `${word}!` : text;
}

/** The voice to start with: one from the person's own part of the world. */
export function firstVoiceFor(language: string): NaturalVoice {
  const british = /^en-(gb|ie|au|nz|za|in)/i.test(language);
  return NATURAL_VOICES.find((voice) => voice.lang === (british ? 'en-GB' : 'en-US'))!;
}
