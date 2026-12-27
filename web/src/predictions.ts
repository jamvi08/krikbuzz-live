import { useCallback, useEffect, useRef, useState } from 'react';
import { currentInnings, plural } from './scoring.ts';
import { request, type User } from './session.ts';
import type { MatchInfo, MatchState, MatchStatus, OverId, Standing } from './types.ts';

/** The ranges a fan can pick, lowest first, with how a screen reader should say them. */
export const BUCKETS = [
  ['0-5', '0 to 5 runs'],
  ['6-10', '6 to 10 runs'],
  ['11+', '11 runs or more'],
] as const;
export type Bucket = (typeof BUCKETS)[number][0];

/** The fewest and the most runs that a range stands for. */
export const LIMITS: Record<Bucket, [number, number]> = { '0-5': [0, 5], '6-10': [6, 10], '11+': [11, Infinity] };
export const bucketOf = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

export interface Prediction extends OverId {
  bucket: Bucket;
  /** What the over brought. Null until it ends, or if the innings ended before it came. */
  runs: number | null;
  /** Null until the over ends. */
  points: number | null;
}

export const sameOver = (a: OverId, b: OverId) => a.loop === b.loop && a.innings === b.innings && a.over === b.over;

/** The next over nobody has bowled a ball of: the only one the app offers. Null if there is none. */
export function nextOver(match: MatchInfo, state: MatchState, play: MatchStatus | null = null): OverId | null {
  if (play?.phase === 'finished') return null;
  const inn = currentInnings(state);
  if (!inn.done && inn.over.number < match.overs) {
    return { loop: state.loop, innings: inn.number, over: inn.over.number + 1 };
  }
  if (inn.number === 1) return { loop: state.loop, innings: 2, over: 1 };
  if (play && !play.repeats) return null;
  return { loop: state.loop + 1, innings: 1, over: 1 };
}

/** The over of the last ball, which may just have ended. */
export function lastOver(state: MatchState): OverId {
  const inn = currentInnings(state);
  return { loop: state.loop, innings: inn.number, over: inn.over.number };
}

/** When the next over starts, to follow "Closes", "You can predict again" or "Your five starts". */
export function whenItStarts(state: MatchState, next: OverId): string {
  const inn = currentInnings(state);
  const underWay = inn.over.number > inn.overRuns.length;
  return `when over ${next.over} starts, ${underWay ? `in ${plural(6 - (inn.balls % 6), 'ball')}` : 'with the next ball'}.`;
}

/** "over 7", or with the innings or match when that is not the one being played. */
export function overName(id: OverId, state: MatchState): string {
  if (id.loop > state.loop) return `over ${id.over} of the next match`;
  if (id.innings > currentInnings(state).number) return `over ${id.over} of the second innings`;
  return `over ${id.over}`;
}

export function resultLine({ over, runs, points }: Prediction): string {
  if (runs === null) return `Over ${over} was not bowled, so your pick does not count.`;
  return `Over ${over} brought ${plural(runs, 'run')}. You scored ${plural(points ?? 0, 'point')}.`;
}

/** How a pick is doing while its over is being bowled. */
export function soFar(bucket: Bucket, runs: number): string {
  const [low, high] = LIMITS[bucket];
  if (runs < low) return `${plural(low - runs, 'more run')} needed`;
  return runs > high ? 'Went past it' : high === Infinity ? 'You have it' : 'On it, hold there';
}

/** How many picks in a row were exactly right, up to the last over that was scored. */
export function streak(predictions: Prediction[]): number {
  const scored = predictions.filter((p) => p.points !== null && p.runs !== null);
  const miss = scored.findIndex((p) => p.points !== 10);
  return miss < 0 ? scored.length : miss;
}

interface Mine {
  predictions: Prediction[];
  standing: Standing | null;
}

export interface Picks {
  /** Newest first. Null until loaded, or when nobody is signed in. */
  mine: Mine | null;
  failed: boolean;
  reload: () => void;
  save: (over: OverId, bucket: Bucket) => Promise<void>;
}

/**
 * The signed-in fan's own predictions. The server scores an over in the same step that
 * saves its last ball, so seeing that ball means the points are ready to be read.
 */
export function usePicks(match: MatchInfo | null, state: MatchState | null, user: User | null, watching: boolean, tell: (text: string) => void): Picks {
  const [mine, setMine] = useState<Mine | null>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef({ mine, failed, call: 0 });
  Object.assign(latest.current, { mine, failed });
  const path = match && user ? `/api/matches/${match.id}/predictions` : null;

  const reload = useCallback(async () => {
    const call = ++latest.current.call; // an answer that arrives after a newer question is ignored
    if (!path) return;
    try {
      const next = await request<Mine>('GET', path);
      if (call !== latest.current.call) return;
      const before = latest.current.mine?.predictions ?? [];
      const result = next.predictions.find((p) => p.points !== null && before.some((b) => b.points === null && sameOver(b, p)));
      if (result) tell(resultLine(result));
      setMine(next);
      setFailed(false);
    } catch {
      if (call === latest.current.call) setFailed(true);
    }
  }, [path, tell]);

  // A different fan, or nobody: forget what we knew.
  const userId = user?.id;
  useEffect(() => {
    setMine(null);
    setFailed(false);
    void reload();
  }, [userId, reload]);

  // Ask again when an over ends, but only if there is something to learn from it.
  const inn = state && currentInnings(state);
  const finished = inn ? `${state.loop}.${inn.number}.${inn.overRuns.length}` : '';
  useEffect(() => {
    const known = latest.current.mine;
    if (known ? watching || known.predictions.some((p) => p.points === null) : watching && latest.current.failed) void reload();
  }, [finished, watching, reload]);

  const save = async (over: OverId, bucket: Bucket) => {
    try {
      const { prediction } = await request<{ prediction: Prediction }>('POST', path!, { innings: over.innings, over: over.over, bucket });
      setMine((known) => ({ standing: known?.standing ?? null, predictions: [prediction, ...(known?.predictions ?? [])] }));
    } finally {
      void reload(); // for the new place, or because a refusal can mean a pick made on another phone
    }
  };
  return { mine, failed, reload, save };
}
