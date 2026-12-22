import { useCallback, useEffect, useState } from 'react';
import { access, modelKey, viewportSize } from './access/controller';
import { keepScreenOn } from './state/awake';
import { useSettings } from './state/settings';
import { useTalk } from './state/talk';
import { TRIAL_LIMIT_MS, useTrial } from './state/trial';
import { HandsFreeMenu, MethodTrial } from './ui/HandsFreeMenu';
import { Menu, StartGate, unlockEverything } from './ui/overlays';
import { ShowView } from './ui/ShowView';
import { go, useAccessStatus, useMediaQuery, useRoute } from './ui/hooks';
import { CalibrationView } from './views/CalibrationView';
import { SettingsView } from './views/SettingsView';
import { StatusPill, TalkView } from './views/TalkView';
import { WelcomeView } from './views/WelcomeView';

export function App() {
  const route = useRoute();
  const settings = useSettings();
  const status = useAccessStatus();
  const prefersDark = useMediaQuery('(prefers-color-scheme: dark)');
  /** The menu, and how it was opened: from its button, or by holding the eyes closed. */
  const [menu, setMenu] = useState<null | 'pointer' | 'eyes'>(null);
  const trial = useTrial((state) => state.trial);
  const showing = useTalk((state) => state.showing !== null);

  // Theme and motion are attributes on the page so the stylesheet can do the rest.
  const theme = settings.look.theme === 'system' ? (prefersDark ? 'dark' : 'light') : settings.look.theme;
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.colors = settings.look.colorCoding ? 'on' : 'off';
    root.dataset.motion = settings.look.reduceMotion ? 'reduced' : 'full';
    const bar = getComputedStyle(root).getPropertyValue('--bg').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bar || '#f4f1ea');
  }, [theme, settings.look.colorCoding, settings.look.reduceMotion]);

  // Keep the hands-free controller in step with the settings and saved calibrations.
  useEffect(() => {
    access.configure(settings.access, settings.models);
  }, [settings.access, settings.models]);

  useEffect(
    () =>
      access.on((event) => {
        if (event.type === 'menu') {
          // The way out when pointing has drifted, so nothing may lie on top of it.
          useTalk.getState().hide();
          setMenu((current) => current ?? 'eyes');
        }
        if (event.type === 'model') useSettings.getState().saveModel(event.key, event.model);
      }),
    [],
  );

  // The first real touch or key press of a session unlocks speech and sound. For a finger, browsers count
  // the moment it lifts, not the moment it lands.
  useEffect(() => {
    const unlock = () => unlockEverything();
    const moments = ['pointerup', 'click', 'keydown'] as const;
    for (const moment of moments) window.addEventListener(moment, unlock, { capture: true });
    return () => {
      for (const moment of moments) window.removeEventListener(moment, unlock, { capture: true });
    };
  }, []);

  const method = settings.access.method;
  const onTalk = route === '/';

  // Do not let the screen lock in the middle of a conversation.
  const { awake } = settings.look;
  useEffect(() => (onTalk && method === 'touch' ? keepScreenOn(awake) : undefined), [onTalk, method, awake]);

  // New here: start with the welcome screens.
  useEffect(() => {
    if (!settings.onboarded && route !== '/welcome') go('/welcome');
  }, [settings.onboarded, route]);

  // Back to touch: switch the camera and everything else off. Not while touch is
  // only being tried, though: if it is not confirmed, the old method must be able
  // to come back without anyone having to tap.
  useEffect(() => {
    if (method === 'touch' && status.active && !trial) access.disable();
  }, [method, status.active, trial]);

  // A trial of a new method cannot hang: whatever happens, the old one returns.
  useEffect(() => {
    if (!trial) return;
    const timer = window.setTimeout(() => {
      useTrial.getState().revert();
      go('/');
    }, TRIAL_LIMIT_MS);
    return () => window.clearTimeout(timer);
  }, [trial]);

  // Pointing with eyes or head needs a calibration for this screen first.
  useEffect(() => {
    if (!onTalk || !status.active || status.calibrating) return;
    if ((method === 'gaze' || method === 'head') && status.camera === 'running') {
      const model = settings.models[modelKey(method, viewportSize())];
      if (!model || !status.calibrated) go('/calibrate');
    }
  }, [onTalk, method, status.active, status.calibrating, status.calibrated, status.camera, settings.models]);

  // Leaving the board closes the menu; it belongs to the board.
  useEffect(() => {
    if (!onTalk) setMenu(null);
  }, [onTalk]);

  const start = useCallback(() => {
    unlockEverything();
    void access.enable();
  }, []);

  const needsGate = settings.onboarded && onTalk && method !== 'touch' && !status.active;
  const handsFree = status.active && method !== 'touch';
  // Ask "is this working?" once the new method can actually be used.
  const pointing = method === 'gaze' || method === 'head';
  const trialReady = !!trial && onTalk && !status.calibrating && (!pointing || (status.camera === 'running' && status.calibrated));

  return (
    <div className="app">
      {route === '/welcome' ? (
        <WelcomeView />
      ) : route === '/calibrate' ? (
        <CalibrationView />
      ) : route.startsWith('/settings') ? (
        <SettingsView route={route} />
      ) : (
        <>
          <TalkView onMenu={() => setMenu('pointer')} />
          <StatusPill status={status} />
          {trialReady ? (
            <MethodTrial />
          ) : menu && handsFree ? (
            <HandsFreeMenu status={status} via={menu} onClose={() => setMenu(null)} />
          ) : menu ? (
            <Menu status={status} onClose={() => setMenu(null)} />
          ) : null}
          {showing ? <ShowView /> : null}
          {needsGate ? <StartGate onStart={start} /> : null}
        </>
      )}
    </div>
  );
}
