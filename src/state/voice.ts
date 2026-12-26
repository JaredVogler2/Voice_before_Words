import { natural } from '../speech/natural';
import { firstVoiceFor, isNaturalUri, naturalUri, naturalVoice } from '../speech/naturalVoices';
import type { SpeakOptions } from '../speech/speaker';
import { useSettings } from './settings';

/** Which voice, how fast and how loud, as set in the settings. */
export function speakOptions(change: Partial<SpeakOptions> = {}): SpeakOptions {
  const { voice } = useSettings.getState();
  return {
    rate: voice.rate,
    pitch: voice.pitch,
    volume: voice.volume,
    voiceUri: voice.voiceUri,
    backupUri: voice.backupUri,
    language: voice.language,
    onDeviceVoicesOnly: voice.onDeviceOnly,
    pronunciations: voice.pronunciations,
    ...change,
  };
}

/** For trying a voice out: hearing the right one matters more than hearing it at once. */
export const SAMPLE_PATIENCE_MS = 25_000;

export function chooseVoiceUri(uri: string): void {
  const { voice, patch } = useSettings.getState();
  // Leaving one of the device's voices for a natural one: remember it, to stand in when needed.
  const backupUri = !isNaturalUri(uri) ? uri : isNaturalUri(voice.voiceUri) ? voice.backupUri : voice.voiceUri;
  patch('voice', { voiceUri: uri, backupUri });
}

/** Download the natural voices, then use one: that is what they were asked for. */
export async function installNaturalVoices(): Promise<void> {
  // This was a tap, which is what a browser wants before it will play sound.
  const installing = natural.install();
  natural.unlock();
  if (!(await installing)) return;
  const { voice } = useSettings.getState();
  if (!naturalVoice(voice.voiceUri)) chooseVoiceUri(naturalUri(firstVoiceFor(voice.language).id));
  await startNaturalVoice();
}

export async function removeNaturalVoices(): Promise<void> {
  const { voice } = useSettings.getState();
  if (isNaturalUri(voice.voiceUri)) chooseVoiceUri(voice.backupUri);
  await natural.remove();
}

/** Get the chosen natural voice ready, if there is one, so the first sentence is not kept waiting. */
export async function startNaturalVoice(): Promise<void> {
  const here = await natural.check();
  const chosen = naturalVoice(useSettings.getState().voice.voiceUri);
  if (here && chosen) await natural.start(chosen.id);
}
