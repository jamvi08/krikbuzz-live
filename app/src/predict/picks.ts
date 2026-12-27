import { currentInnings, plural } from '@web/scoring.ts';
import type { MatchInfo, MatchState, MatchStatus, OverId, Standing } from '@web/types.ts';
import type { User } from '../account/session.ts';
import type { Board } from '../live/store.ts';

/** The ranges a fan can pick, lowest first, with how a screen reader should say them. */
export const BUCKETS = [
  ['0-5', '0 to 5 runs'],
  ['6-10', '6 to 10 runs'],
  ['11+', '11 runs or more'],
] as const;
export type Bucket = (typeof BUCKETS)[number][0];

export interface Prediction extends OverId {
  bucket: Bucket;
  /** What the over brought. Null until it ends, or if the innings ended before it came. */
  runs: number | null;
  /** Null until the over ends. */
  points: number | null;
}

export const sameOver = (a: OverId, b: OverId) => a.loop === b.loop && a.innings === b.innings && a.over === b.over;

/** The next over nobody has bowled a ball of: the only one the app offers. Null if the match has no more overs. */
export function nextOver(match: MatchInfo, state: MatchState, play: MatchStatus | null = null): OverId | null {
  if (play?.phase === 'finished') return null;
  const inn = currentInnings(state);
  if (!inn.done && inn.over.number < match.overs) return { loop: state.loop, innings: inn.number, over: inn.over.number + 1 };
  if (inn.number === 1) return { loop: state.loop, innings: 2, over: 1 };
  if (play && !play.repeats) return null;
  return { loop: state.loop + 1, innings: 1, over: 1 };
}

/** The over of the last ball, which may just have ended. */
export function lastOver(state: MatchState): OverId {
  const inn = currentInnings(state);
  return { loop: state.loop, innings: inn.number, over: inn.over.number };
}

/** When predictions for the next over close, to follow "Closes" or "You can predict again". */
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

/** How a pick is doing, for the last column of the table. */
export function outcome(p: Prediction, state: MatchState): { runs: string; points: string } {
  if (p.points !== null) return p.runs === null ? { runs: '', points: 'Not bowled' } : { runs: String(p.runs), points: String(p.points) };
  return sameOver(p, lastOver(state)) ? { runs: String(currentInnings(state).over.runs), points: 'In play' } : { runs: '', points: 'Waiting' };
}

/** "First innings, earlier match", when that is not the one being played. */
export function whichInnings(p: OverId, state: MatchState): string | undefined {
  if (p.loop === state.loop && p.innings === currentInnings(state).number) return undefined;
  const match = p.loop < state.loop ? ', earlier match' : p.loop > state.loop ? ', next match' : '';
  return `${p.innings === 1 ? 'First' : 'Second'} innings${match}`;
}

export interface Mine {
  predictions: Prediction[];
  standing: Standing | null;
}

export interface PicksView {
  /** Newest first. Null until loaded, or when nobody is signed in. */
  mine: Mine | null;
  failed: boolean;
}

export interface PicksOptions {
  path: (matchId: string) => string;
  request: <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T>;
  tell: (text: string) => void;
}

/**
 * The signed-in fan's own predictions. The server scores an over in the same step that saves its
 * last ball, so seeing that ball means that the points are ready to be read. Nothing is asked in
 * between.
 */
export class Picks {
  private view: PicksView = { mine: null, failed: false };
  private listeners = new Set<() => void>();
  private userId: string | undefined;
  private matchId = '';
  private finished = '';
  private call = 0;
  private watching = false;

  constructor(private opts: PicksOptions) {}

  getView = () => this.view;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** To be told after every ball, when somebody signs in or out, and when the fan goes to another match. */
  follow(board: Board, user: User | null) {
    if (user?.id !== this.userId || board.id !== this.matchId) {
      this.userId = user?.id;
      this.matchId = board.id;
      this.call++; // whatever is on its way was for somebody else, or about another match
      this.change({ mine: null, failed: false });
      this.finished = '';
    }
    if (!user || !board.linked || !board.state) return;
    const inn = currentInnings(board.state);
    const finished = `${board.state.loop}.${inn.number}.${inn.overRuns.length}`;
    if (finished === this.finished) return;
    const first = this.finished === '';
    this.finished = finished;
    if (first || this.worthIt()) void this.reload();
  }

  /** Is the Predict screen open? */
  watch(watching: boolean) {
    this.watching = watching;
    if (watching && this.userId && !this.view.mine) void this.reload();
  }

  reload = async () => {
    if (!this.userId) return;
    const call = ++this.call; // an answer that arrives after a newer question is ignored
    try {
      const next = await this.opts.request<Mine>('GET', this.opts.path(this.matchId));
      if (call !== this.call) return;
      const before = this.view.mine?.predictions ?? [];
      const result = next.predictions.find((p) => p.points !== null && before.some((b) => b.points === null && sameOver(b, p)));
      if (result) this.opts.tell(resultLine(result));
      this.change({ mine: next, failed: false });
    } catch {
      if (call === this.call) this.change({ ...this.view, failed: true });
    }
  };

  save = async (over: OverId, bucket: Bucket) => {
    const { matchId } = this;
    try {
      const { prediction } = await this.opts.request<{ prediction: Prediction }>('POST', this.opts.path(matchId), { innings: over.innings, over: over.over, bucket });
      if (matchId !== this.matchId) return;
      const known = this.view.mine;
      this.change({ mine: { standing: known?.standing ?? null, predictions: [prediction, ...(known?.predictions ?? [])] }, failed: false });
    } finally {
      void this.reload(); // for the new place, or because a refusal can mean a pick made on another phone
    }
  };

  /** Is there anything to learn from an over that has just ended? */
  private worthIt() {
    const { mine, failed } = this.view;
    return mine ? this.watching || mine.predictions.some(({ points }) => points === null) : failed;
  }

  private change(view: PicksView) {
    this.view = view;
    for (const listener of this.listeners) listener();
  }
}
