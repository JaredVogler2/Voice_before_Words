import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { access } from '../access/controller';
import { useSettings } from '../state/settings';
import { useTalk } from '../state/talk';
import { Icon } from './Icon';
import { useCloseRequest, useViewport } from './hooks';

/** Without hands, it goes away by itself after this long, so it can never be a trap. */
const SHOW_TIMEOUT_MS = 45_000;

/**
 * A message filling the screen, for the other person to read. For a noisy
 * room, for someone who does not hear well, and above all for when the voice
 * did not work: then it opens by itself, so a sentence is never lost in silence.
 */
export function ShowView() {
  const showing = useTalk((state) => state.showing)!;
  const sayPhrase = useTalk((state) => state.sayPhrase);
  const hide = useTalk((state) => state.hide);
  const method = useSettings((state) => state.access.method);
  const viewport = useViewport();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLParagraphElement | null>(null);
  /** Turned to face someone sitting opposite, with the device flat on a table. */
  const [turned, setTurned] = useState(false);
  useCloseRequest(hide);

  useEffect(() => {
    access.layoutChanged();
  }, []);

  useEffect(() => {
    if (method === 'touch') return;
    const timer = window.setTimeout(hide, SHOW_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [method, hide, showing, turned]);

  // The largest letters that let the whole message fit.
  useLayoutEffect(() => {
    const box = boxRef.current;
    const text = textRef.current;
    if (!box || !text) return;
    let least = 20;
    let most = 220;
    while (most - least > 1) {
      const size = (least + most) / 2;
      text.style.fontSize = `${size}px`;
      if (text.scrollHeight <= box.clientHeight && text.scrollWidth <= box.clientWidth) least = size;
      else most = size;
    }
    text.style.fontSize = `${Math.floor(least)}px`;
  }, [showing.text, showing.problem, viewport]);

  const large = method === 'gaze' || method === 'head';
  return (
    <div className="show" role="dialog" aria-modal="true" aria-label="Message to show" data-access-scope>
      {showing.problem ? (
        <p className="note bad" role="alert">
          <Icon name="warning" />
          <span>{showing.problem}</span>
        </p>
      ) : null}
      <div className="show-box" ref={boxRef} data-turned={turned || undefined}>
        <p ref={textRef}>{showing.text}</p>
      </div>
      <div className="show-actions" data-large={large || undefined} data-access-group="show">
        <button type="button" className="hf-cell" data-access="show:say" onClick={() => sayPhrase(showing.text)}>
          <Icon name="speaker" />
          <span>Say it</span>
        </button>
        <button type="button" className="hf-cell" aria-pressed={turned} data-access="show:turn" onClick={() => setTurned(!turned)}>
          <Icon name="turn" />
          <span>Turn round</span>
        </button>
        <button type="button" className="hf-cell primary" data-access="show:close" onClick={hide}>
          <Icon name="back" />
          <span>Close</span>
        </button>
      </div>
    </div>
  );
}
