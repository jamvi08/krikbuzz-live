import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { LiveView } from './live.ts';
import { momentOf, type Moment } from './moments.ts';

/** Shorter than the wait for the next ball. */
const LASTS_MS = 2300;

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
    const timer = setTimeout(() => setMoment(null), LASTS_MS);
    return () => clearTimeout(timer);
  }, [moment]);
  return moment;
}

const WORDS = { four: 'Four', six: 'Six', wicket: 'Out' };

/** Numbers for the stylesheet. */
const vars = (values: Record<string, string | number>) => values as CSSProperties;

/** Covers the scoreboard for a moment. Screen readers get the same news from the Announcer. */
export function MomentBand({ moment: { kind, mood, text, score } }: { moment: Moment }) {
  return (
    <div className={`moment moment--${kind} moment--${mood}`} style={vars({ '--lasts': `${LASTS_MS}ms` })} aria-hidden="true">
      {mood === 'happy' && <Pieces />}
      {mood === 'sad' && kind === 'wicket' && <Rain />}
      {kind === 'wicket' ? <Stumps /> : <Flight kind={kind} />}
      <p className="moment__word">
        {[...WORDS[kind]].map((letter, i) => (
          <span key={i} style={vars({ '--i': i })}>
            {letter}
          </span>
        ))}
      </p>
      <p className="moment__line">
        <span>{text}</span> <strong>{score}</strong>
      </p>
    </div>
  );
}

/** Torn paper, thrown from behind the word. The angles are spread evenly, so every throw looks full. */
function Pieces() {
  return Array.from({ length: 18 }, (_, i) => {
    const angle = i * 2.4;
    const far = 90 + ((i * 37) % 80);
    const place = { '--x': `${Math.round(Math.cos(angle) * far)}px`, '--y': `${Math.round(Math.sin(angle) * far)}px`, '--turn': `${(i % 2 ? 1 : -1) * (180 + i * 20)}deg`, '--i': i % 6 };
    return <i key={i} className="moment__piece" style={vars(place)} />;
  });
}

function Rain() {
  return Array.from({ length: 14 }, (_, i) => <i key={i} className="moment__drop" style={vars({ '--at': `${(i * 37) % 100}%`, '--i': (i * 5) % 14 })} />);
}

/** The ball, with two shadows of itself behind it. Six: up and away. Four: along the ground and into the rope. */
function Flight({ kind }: { kind: 'four' | 'six' }) {
  return (
    <>
      {kind === 'four' && <i className="moment__rope" />}
      {[2, 1, 0].map((behind) => (
        <span key={behind} className="moment__across" style={vars({ '--behind': behind })}>
          <span className="moment__up">
            <svg className="moment__ball" viewBox="0 0 40 40">
              <circle cx="20" cy="20" r="18" />
              <path d="M13 5c7 9 7 21 0 30M19 4c7 10 7 22 0 32" />
            </svg>
          </span>
        </span>
      ))}
    </>
  );
}

function Stumps() {
  return (
    <svg className="moment__stumps" viewBox="0 0 120 160">
      {[30, 60, 90].map((x, i) => (
        <rect key={x} className="moment__stump" style={vars({ '--i': i - 1 })} x={x - 5} y="40" width="10" height="116" rx="2" />
      ))}
      {[45, 75].map((x, i) => (
        <rect key={x} className="moment__bail" style={vars({ '--i': i ? 1 : -1 })} x={x - 13} y="31" width="26" height="7" rx="2" />
      ))}
    </svg>
  );
}
