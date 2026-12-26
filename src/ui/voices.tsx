import { useEffect, useState, useSyncExternalStore } from 'react';
import { natural, type NaturalSnapshot } from '../speech/natural';
import { DOWNLOAD_MB, FIRST_VOICES, NATURAL_VOICES, naturalUri, naturalVoice, type NaturalVoice } from '../speech/naturalVoices';
import { speaker } from '../speech/speaker';
import { rankVoices, type VoiceInfo } from '../speech/voices';
import { useSettings } from '../state/settings';
import { chooseVoiceUri, installNaturalVoices, removeNaturalVoices, SAMPLE_PATIENCE_MS, speakOptions, startNaturalVoice } from '../state/voice';
import { Icon } from './Icon';

/** Choosing a voice, wherever that is done: the Voice page, the welcome screens and the hands-free menu. */

export function useNatural(): NaturalSnapshot {
  return useSyncExternalStore(natural.subscribe, () => natural.current, () => natural.current);
}

/** The voices this device has of its own, best first. `null` until they are known. */
export function useDeviceVoices(max: number): VoiceInfo[] | null {
  const { language, onDeviceOnly } = useSettings().voice;
  const [voices, setVoices] = useState<VoiceInfo[] | null>(null);
  useEffect(() => {
    let current = true;
    void speaker.whenVoicesReady().then((list) => {
      if (current) setVoices(rankVoices(list, language, onDeviceOnly).slice(0, max));
    });
    return () => {
      current = false;
    };
  }, [language, onDeviceOnly, max]);
  return voices;
}

/** Whether the natural voices are here to be chosen from. */
export const isHere = ({ status }: NaturalSnapshot): boolean => status === 'saved' || status === 'loading' || status === 'ready';

export const describeNatural = (voice: NaturalVoice): string => `${voice.who} · ${voice.lang === 'en-GB' ? 'British' : 'American'}`;

/** Say a sentence in the chosen voice. Resolves to whether it was heard. */
export async function hearVoice(text = 'Hello. This is my voice.'): Promise<boolean> {
  speaker.unlock();
  const result = await speaker.speak(text, speakOptions({ patienceMs: SAMPLE_PATIENCE_MS }));
  return result.outcome !== 'failed';
}

export function VoiceOption({ uri, name, detail, checked, onChoose }: { uri: string; name: string; detail: string; checked: boolean; onChoose: (uri: string) => void }) {
  return (
    <button type="button" className="option" role="radio" aria-checked={checked} data-access={`voice:${uri}`} onClick={() => onChoose(uri)}>
      <span className="option-icon"><Icon name="speaker" /></span>
      <span>
        <span className="row-title" style={{ display: 'block' }}>{name}</span>
        <span className="row-help" style={{ display: 'block' }}>{detail}</span>
      </span>
    </button>
  );
}

export function DeviceVoiceOptions({ voices, chosen, onChoose }: { voices: VoiceInfo[]; chosen: string | undefined; onChoose: (uri: string) => void }) {
  return (
    <>
      {voices.map((voice) => (
        <VoiceOption
          key={voice.uri}
          uri={voice.uri}
          name={voice.name}
          detail={`${voice.tier === 'natural' ? 'The best on this device' : voice.tier === 'good' ? 'Good' : 'Basic'} · ${voice.lang}${voice.onDevice ? '' : ' · uses the internet'}`}
          checked={chosen === voice.uri}
          onChoose={onChoose}
        />
      ))}
    </>
  );
}

/** Getting the natural voices, and choosing one. */
export function NaturalVoices({ onChoose, manage }: { onChoose: (uri: string) => void; manage?: boolean }) {
  const { status, progress, problem, pace } = useNatural();
  const chosen = naturalVoice(useSettings().voice.voiceUri);
  const [all, setAll] = useState(false);
  const [removing, setRemoving] = useState(false);

  // Whoever opens this page is likely to try one. Have it ready.
  useEffect(() => {
    void startNaturalVoice();
  }, []);

  if (status === 'checking') return null;
  if (status === 'unsupported') {
    return <p className="small">This browser is too old for the natural voices this app can download. Updating the device may bring them.</p>;
  }

  if (status === 'absent' || status === 'downloading' || status === 'broken') {
    const percent = Math.floor(progress * 100);
    return (
      <div className="stack">
        <p className="muted">
          Voices that sound much more like a person. They are free, and once downloaded they are made on this device and work without the internet.
        </p>
        {status === 'absent' && chosen ? <p className="note warn">You chose {chosen.name}, which is not on this device now. Until it is downloaded, the device’s own voice speaks.</p> : null}
        {problem ? <p className="note bad" role="alert">{problem}</p> : null}
        {status === 'downloading' ? (
          <>
            <div className="progress" role="progressbar" aria-label="Downloading natural voices" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
              <i style={{ width: `${percent}%` }} />
            </div>
            <div className="inline" style={{ justifyContent: 'space-between' }}>
              <span className="muted">{percent}% downloaded. You can carry on using the app.</span>
              <button type="button" className="btn quiet" data-access="voice:natural-stop" onClick={() => natural.cancelInstall()}>Stop</button>
            </div>
          </>
        ) : (
          <>
            <button type="button" className="btn primary" data-access="voice:natural-get" onClick={() => void installNaturalVoices()}>
              <Icon name="download" />
              {status === 'broken' ? 'Try again' : `Download natural voices (${DOWNLOAD_MB} MB)`}
            </button>
            <p className="small">
              Best done on Wi‑Fi. Most of it comes from Hugging Face, a site that shares speech models. It sees this device’s internet address, as any site does, and never what you say.
            </p>
          </>
        )}
      </div>
    );
  }

  const shown = all ? NATURAL_VOICES : NATURAL_VOICES.filter((voice, index) => index < FIRST_VOICES || voice === chosen);
  return (
    <div className="stack">
      {status === 'loading' && chosen ? <p className="note" role="status">Getting {chosen.name} ready. This takes a few seconds when the app opens.</p> : null}
      {status === 'ready' && chosen && pace > 0 && pace < 1 ? (
        <p className="note warn">This device makes speech slowly, so there is a short wait before each new sentence. One of the device’s own voices will answer faster.</p>
      ) : null}
      <div className="options" role="radiogroup" aria-label="Natural voices">
        {shown.map((voice) => (
          <VoiceOption key={voice.id} uri={naturalUri(voice.id)} name={voice.name} detail={describeNatural(voice)} checked={voice === chosen} onChoose={onChoose} />
        ))}
      </div>
      {all ? null : (
        <button type="button" className="btn" data-access="voice:natural-all" onClick={() => setAll(true)}>
          Show all {NATURAL_VOICES.length} natural voices
        </button>
      )}
      {!manage ? null : removing ? (
        <div className="inline" style={{ justifyContent: 'space-between' }}>
          <span className="muted">Remove them? Using one again means another download.</span>
          <span className="inline">
            <button type="button" className="btn danger" onClick={() => { setRemoving(false); void removeNaturalVoices(); }}>Remove</button>
            <button type="button" className="btn" onClick={() => setRemoving(false)}>Keep</button>
          </span>
        </div>
      ) : (
        <button type="button" className="btn quiet" onClick={() => setRemoving(true)}>Remove natural voices from this device</button>
      )}
    </div>
  );
}

/** Choose a voice and hear it. */
export function chooseAndHear(uri: string, text?: string): Promise<boolean> {
  chooseVoiceUri(uri);
  return hearVoice(text);
}
