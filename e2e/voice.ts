import type { Page } from '@playwright/test';

/**
 * A voice that always works. The browsers used for testing often have none
 * installed, and the app says so when nothing is spoken. What was spoken is
 * kept in `window.said`. Set `window.voiceFails` to an error name, or to
 * "silent" for an engine that does nothing at all, to break it.
 */
export async function fakeVoice(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { voiceFails?: string; said: string[]; SpeechSynthesisUtterance: unknown };
    w.said = [];
    type Utterance = { text: string; onstart?: (event: object) => void; onend?: (event: object) => void; onerror?: (event: object) => void };
    w.SpeechSynthesisUtterance = class {
      volume = 1;
      constructor(public text: string) {}
    };
    const synth = {
      speaking: false,
      pending: false,
      getVoices: () => [{ voiceURI: 'test', name: 'Test voice', lang: 'en-US', localService: true, default: true }],
      addEventListener() {},
      resume() {},
      cancel() {
        this.speaking = false;
      },
      speak(utterance: Utterance) {
        if (w.voiceFails === 'silent') return;
        if (w.voiceFails) {
          const error = w.voiceFails;
          setTimeout(() => utterance.onerror?.({ error }), 10);
          return;
        }
        this.speaking = true;
        setTimeout(() => utterance.onstart?.({}), 5);
        setTimeout(() => {
          this.speaking = false;
          if (utterance.text.trim()) w.said.push(utterance.text);
          utterance.onend?.({});
        }, 120);
      },
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  });
}
