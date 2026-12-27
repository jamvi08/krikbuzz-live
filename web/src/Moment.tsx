import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { react } from './crowd.ts';
import type { LiveView } from './live.ts';
import { momentOf, type Moment } from './moments.ts';
import { drawPaper, drawStadium, IMPACT, STILL, type Look } from './stadium.ts';

/** Shorter than the wait for the next ball. */
const LASTS_MS = 2450;

/** The four, six or wicket that has just happened. Balls that were missed, or fell while the app was hidden, are not replayed. */
export function useMoment({ match, state, balls, status }: LiveView, team: string | null): Moment | null {
  const [moment, setMoment] = useState<Moment | null>(null);
  const seen = useRef<number>(undefined);
  const ball = balls[0];

  useEffect(() => {
    if (!match || !state || !ball) return;
    const next = seen.current !== undefined && ball.seq === seen.current + 1;
    seen.current = ball.seq;
    if (!next || status !== 'live' || document.hidden) return;
    const found = momentOf(match, state, ball, team);
    if (found) setMoment(found);
  }, [ball]);

  useEffect(() => {
    if (!moment) return;
    react(moment);
    const timer = setTimeout(() => setMoment(null), LASTS_MS);
    return () => clearTimeout(timer);
  }, [moment]);
  return moment;
}

/** Covers the scoreboard for a moment. Screen readers get the same news from the Announcer. */
export function MomentBand({ moment }: { moment: Moment }) {
  const { mood, text, score } = moment;
  const stadium = useRef<HTMLCanvasElement>(null);
  const paper = useRef<HTMLCanvasElement>(null);
  useEffect(() => play(moment, stadium.current!, paper.current), []);

  return (
    <>
      <div className={`moment moment--${mood}`} style={{ '--lasts': `${LASTS_MS}ms` } as CSSProperties} aria-hidden="true">
        <canvas ref={stadium} />
        <p className="moment__line">
          <span>{text}</span> <strong>{score}</strong>
        </p>
      </div>
      {mood === 'happy' && <canvas ref={paper} className="moment-paper" aria-hidden="true" />}
    </>
  );
}

/** Draws until the moment is over. Returns how to stop. */
function play(moment: Moment, stadium: HTMLCanvasElement, paper: HTMLCanvasElement | null): () => void {
  const look = lookOf(stadium);
  const band = sized(stadium, 2);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    drawStadium(band.pen, band.width, band.height, STILL, moment, look);
    return () => {};
  }

  const page = paper && sized(paper, 1.5);
  const cannons = paper ? stadium.getBoundingClientRect().bottom - paper.getBoundingClientRect().top : 0;
  let start: number | undefined;
  let frame = requestAnimationFrame(function draw(now) {
    const t = (now - (start ??= now)) / 1000;
    drawStadium(band.pen, band.width, band.height, t, moment, look);
    if (page) drawPaper(page.pen, page.width, page.height, cannons, t - IMPACT[moment.kind], LASTS_MS / 1000 - IMPACT[moment.kind], look);
    frame = requestAnimationFrame(draw);
  });
  return () => cancelAnimationFrame(frame);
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
  };
}
