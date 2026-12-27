import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { comment } from './commentary.ts';
import { react } from './crowd.ts';
import type { LiveView } from './live.ts';
import { momentOf, type Moment } from './moments.ts';
import type { Look } from './drawing.ts';
import { signed } from './fives.ts';
import { BAND, drawShow, showLasts } from './squad.ts';
import { drawStadium, drawStands, STILL } from './stadium.ts';
import type { Ball } from './types.ts';

const wantsCalm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The four, six or wicket that has just happened. The commentator and the crowd are heard from here
 * too. It belongs to the app and not to one screen, so they carry on wherever the fan goes. Balls
 * that were missed, or fell while the app was hidden, are not replayed.
 */
export function useMoment({ match, state, balls, status }: LiveView, team: string | null): Moment | null {
  const [moment, setMoment] = useState<Moment | null>(null);
  const seen = useRef<number>(undefined);
  const ball = balls[0];
  // This also moves on when staff take a ball back, which is no news about the ball before it.
  const seq = state?.seq;

  useEffect(() => {
    if (seq === undefined) return;
    const next = seen.current !== undefined && ball?.seq === seen.current + 1;
    seen.current = seq;
    if (!next) setMoment(null); // the ball it was about may have been taken back
    if (!match || !state || !ball) return;
    if (!next || status !== 'live' || document.hidden) return;
    const inn = state.innings[ball.innings - 1];
    if (inn) comment(ball, inn);
    const found = momentOf(match, state, ball, team);
    if (found) setMoment(found);
  }, [seq]);

  useEffect(() => {
    if (!moment) return;
    react(moment);
    const timer = setTimeout(() => setMoment(null), (wantsCalm() ? BAND : showLasts(moment)) * 1000);
    return () => clearTimeout(timer);
  }, [moment]);
  return moment;
}

/** For the stylesheet. */
const lasting = (seconds: number) => ({ '--lasts': `${seconds}s` }) as CSSProperties;

/** Draws picture after picture, with the seconds since the first one, until `draw` says false. Returns how to stop. */
function film(draw: (t: number) => boolean): () => void {
  let start: number | undefined;
  let frame = requestAnimationFrame(function next(now) {
    if (draw((now - (start ??= now)) / 1000)) frame = requestAnimationFrame(next);
  });
  return () => cancelAnimationFrame(frame);
}

/** Covers the scoreboard for a moment. Screen readers get the same news from the Announcer. */
export function MomentBand({ moment, gain = 0 }: { moment: Moment; gain?: number }) {
  const { mood, text, score } = moment;
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const look = lookOf(canvas.current!);
    const { pen, width, height } = sized(canvas.current!, 2);
    if (wantsCalm()) return drawStadium(pen, width, height, STILL, moment, look);
    return film((t) => {
      drawStadium(pen, width, height, t, moment, look);
      return t < BAND;
    });
  }, []);

  return (
    <div className={`moment moment--${mood}`} style={lasting(BAND)} aria-hidden="true">
      <canvas ref={canvas} />
      <p className="moment__line">
        <span>
          {text}
          {gain !== 0 && <em>{signed(gain)} for your five</em>}
        </span>{' '}
        <strong>{score}</strong>
      </p>
    </div>
  );
}

/** The stands around the page: the cheer squad and the fans in front of you. The page under it keeps working. */
export function Show({ moment }: { moment: Moment }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (wantsCalm()) return;
    const look = lookOf(canvas.current!);
    const { pen, width, height } = sized(canvas.current!, 1.5);
    const [board, strip] = ['.score', '.moment__line'].map((name) => document.querySelector(name)!);
    return film((t) => {
      const { left, right, top, bottom } = board!.getBoundingClientRect(); // the page may be scrolled meanwhile
      drawShow(pen, width, height, t, moment, { left, right, top, bottom, strip: strip!.getBoundingClientRect().top }, look);
      return t < showLasts(moment);
    });
  }, []);
  return <canvas ref={canvas} className="show" style={lasting(showLasts(moment))} aria-hidden="true" />;
}

/** The stadium behind the score. It is quiet between the big moments, but every ball stirs it a little. */
export function Stands({ ball }: { ball: Ball | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const look = lookOf(canvas.current!);
    const { pen, width, height } = sized(canvas.current!, 2);
    const stir = !ball || wantsCalm() ? 0 : ball.runs ? 0.9 : 0.35;
    if (!stir) return drawStands(pen, width, height, 0, 0, look);
    return film((t) => {
      const k = Math.min(1, t / 1.2);
      drawStands(pen, width, height, t, stir * Math.sin(k * Math.PI), look);
      return k < 1;
    });
  }, [ball?.seq]);
  return <canvas ref={canvas} className="score__stands" aria-hidden="true" />;
}

/** Sharp on phones with a fine screen, but only up to a point: twice the detail is four times the work. */
function sized(canvas: HTMLCanvasElement, most: number) {
  const { clientWidth: width, clientHeight: height } = canvas;
  const ratio = Math.min(devicePixelRatio, most);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const pen = canvas.getContext('2d')!;
  pen.scale(ratio, ratio);
  return { pen, width, height };
}

function lookOf(element: Element): Look {
  const style = getComputedStyle(element);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return {
    ink: token('--color-ink'),
    paper: token('--color-paper'),
    accent: token('--color-accent'),
    accentDeep: token('--color-accent-deep'),
    slate: token('--color-rule-2'),
    pale: token('--color-on-ink-2'),
    font: token('--font-display'),
    skins: [1, 2, 3].map((n) => token(`--color-skin-${n}`)),
    hairs: [1, 2, 3].map((n) => token(`--color-hair-${n}`)),
  };
}
