import { begun, doing, earnedBy, fiveStart, gainsOf, number, place, playerOf, RIVAL, sideOf, sorted, standing, type Five, type Form, type Gain, type MyFive } from '@web/fives.ts';
import { whenItStarts } from '@web/predictions.ts';
import { currentInnings } from '@web/scoring.ts';
import type { MatchState } from '@web/types.ts';
import type { User } from '../account/session.ts';
import type { Board } from '../live/store.ts';

export interface FivesView {
  /** The two newest fives of the signed-in fan. Null until loaded, or when nobody is signed in. */
  mine: MyFive[] | null;
  failed: boolean;
  /** What the five did lately, newest first. */
  gains: Gain[];
  /** What they did with the last ball. */
  latest: Gain[];
  /** How the players did lately, for whoever is picking. */
  form: Form | null;
}

export interface FivesOptions {
  path: (matchId: string, what: 'five' | 'form') => string;
  request: <T>(method: 'GET' | 'POST', path: string, body?: unknown) => Promise<T>;
}

const KEEP_GAINS = 6;
const NONE: Gain[] = [];
const NOTHING: FivesView = { mine: null, failed: false, gains: NONE, latest: NONE, form: null };

const isOver = ({ state, play }: Board) => state!.result !== null || play?.phase === 'finished';

/**
 * The signed-in fan's own fives, outside React. The points come with every ball, so the server is
 * only asked for what it alone knows: the place among the others after an over, and how it ended.
 */
export class Fives {
  private view = NOTHING;
  private listeners = new Set<() => void>();
  private userId: string | undefined;
  private matchId = '';
  private before: MatchState | null = null;
  private overs = '';
  private loop = 0;
  private formOf = '';
  private call = 0;
  private watching = false;

  constructor(private opts: FivesOptions) {}

  getView = () => this.view;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** To be told after every ball, when somebody signs in or out, and when the fan goes to another match. */
  follow(board: Board, user: User | null) {
    const moved = board.id !== this.matchId;
    if (moved || user?.id !== this.userId) {
      this.matchId = board.id;
      this.userId = user?.id;
      this.call++; // whatever is on its way was for somebody else, or about another match
      this.before = null;
      this.overs = '';
      if (moved) this.formOf = '';
      this.change({ ...NOTHING, form: moved ? null : this.view.form });
    }
    const { state } = board;
    if (!board.linked || !state) return;
    const last = this.before;
    this.before = state;
    this.loop = state.loop;
    if (last && last.seq !== state.seq) this.count(last, state, board);

    const inn = currentInnings(state);
    const over = isOver(board);
    const overs = `${state.loop}.${inn.number}.${inn.overRuns.length}.${over}`;
    if (overs === this.overs) return;
    const first = this.overs === '';
    this.overs = overs;
    const { mine, failed } = this.view;
    if (first || failed || (mine?.length && (this.watching || over || last?.loop !== state.loop))) void this.reload();
    if (this.watching) void this.loadForm();
  }

  /** Is the game open? */
  watch(watching: boolean) {
    this.watching = watching;
    if (!watching || !this.overs) return;
    const { mine } = this.view;
    if (!mine || mine.length) void this.reload();
    void this.loadForm();
  }

  reload = async () => {
    if (!this.userId) return;
    const call = ++this.call; // an answer that arrives after a newer question is ignored
    try {
      const { fives } = await this.opts.request<{ fives: MyFive[] }>('GET', this.opts.path(this.matchId, 'five'));
      if (call === this.call) this.change({ mine: fives, failed: false });
    } catch {
      if (call === this.call) this.change({ failed: true });
    }
  };

  save = async (five: Five) => {
    const { matchId } = this;
    try {
      const { five: saved } = await this.opts.request<{ five: MyFive }>('POST', this.opts.path(matchId, 'five'), five);
      if (matchId !== this.matchId) return;
      this.call++; // an answer from before does not know this one
      this.change({ mine: [saved, ...(this.view.mine ?? []).filter(({ loop }) => loop !== saved.loop)], failed: false });
    } catch (err) {
      void this.reload(); // a refusal can mean that they picked on another phone
      throw err;
    }
  };

  /** What the ball between two scoreboards brought. */
  private count(last: MatchState, state: MatchState, { balls }: Board) {
    const { mine, gains, latest } = this.view;
    const same = last.loop === state.loop;
    const change: Partial<FivesView> = {};
    if (!same && gains.length) change.gains = NONE;
    if (latest.length) change.latest = NONE;
    const here = mine?.find(({ loop }) => loop === state.loop);
    if (here && begun(here, state)) {
      const ball = state.seq === last.seq + 1 && balls[0]?.seq === state.seq ? balls[0] : null;
      // The first ball of its first over: from here on it counts.
      if (!here.base && ball && !begun(here, last)) {
        const base = same ? last.points : {};
        change.mine = mine!.map((five) => (five === here ? { ...five, base } : five));
      } else if (!here.base) void this.reload(); // we were away when it began
      const fresh = ball ? gainsOf(here, ball, last, state).sort((a, b) => b.points - a.points) : NONE;
      if (fresh.length) {
        change.latest = fresh;
        change.gains = [...fresh, ...(change.gains ?? gains)].slice(0, KEEP_GAINS);
      }
    }
    if (Object.keys(change).length) this.change(change);
  }

  private async loadForm() {
    const { matchId, loop } = this;
    const formOf = `${matchId}.${loop}`;
    if (formOf === this.formOf) return;
    this.formOf = formOf;
    try {
      const form = await this.opts.request<Form>('GET', this.opts.path(matchId, 'form'));
      if (formOf === this.formOf) this.change({ form });
    } catch {
      if (formOf === this.formOf) this.formOf = ''; // one can pick without it
    }
  }

  private change(what: Partial<FivesView>) {
    this.view = { ...this.view, ...what };
    for (const listener of this.listeners) listener();
  }
}

/** What the five has right now, or null while none is playing. */
export function pointsNow(mine: MyFive[] | null, { state, play, saved }: Board): number | null {
  if (!state || saved) return null;
  const { now } = sorted(mine, state, play);
  return now?.base ? standing(now, state).mine : null;
}

export type Phase = 'now' | 'next' | 'done';

export interface Duel {
  mine: string;
  rival: string;
  /** How much of the bar is the fan's, from 0 to 1. */
  share: number;
  line: string;
  place: string;
  won: boolean;
}

/** You against the computer, in words. */
export function duel(five: MyFive, phase: Phase, state: MatchState): Duel {
  const { mine, rival } = standing(five, state);
  const ahead = mine - rival;
  const gap = number(Math.abs(ahead));
  const waiting = phase === 'next' || !begun(five, state);
  const [a, b] = [Math.max(mine, 0), Math.max(rival, 0)]; // points can be below zero
  return {
    mine: number(mine),
    rival: number(rival),
    share: a + b ? Math.min(0.92, Math.max(0.08, a / (a + b))) : 0.5,
    line: waiting ? `Locked in. Your five starts ${startsWhen(five, state)}` : phase === 'done' ? ended(ahead, gap) : ahead > 0 ? `You lead by ${gap}` : ahead < 0 ? `${gap} behind ${RIVAL}` : 'All square',
    place: waiting || five.rank === 0 ? '' : five.of > 1 ? `${place(five.rank)} of ${five.of} fans` : phase === 'done' ? 'You were the only fan with a five.' : 'You are the only fan with a five so far.',
    won: phase === 'done' && ahead > 0,
  };
}

const ended = (ahead: number, gap: string) => (ahead > 0 ? `You beat ${RIVAL} by ${gap}` : ahead < 0 ? `${RIVAL} wins by ${gap}` : `A tie with ${RIVAL}`);
const startsWhen = (five: MyFive, state: MatchState) => (five.loop > state.loop ? 'with the next match.' : whenItStarts(state, five).replace(/^when (over \d+) starts/, 'with $1'));

/** One player of a five while the match is on. */
export function member(five: MyFive, of: Five, name: string, { match, state }: Board, roles: Record<string, string>) {
  const player = playerOf(match!, name);
  const here = five.loop === state!.loop;
  const now = here && player ? doing(match!, state!, player, null) : null;
  return {
    small: [sideOf(match!, name), now?.text || (player && roles[player.role])].filter(Boolean).join(', '),
    busy: now?.busy ?? false,
    points: here && five.base ? number(earnedBy(of, name, state!.points, five.base)) : '',
  };
}

export type Leaders = Partial<Pick<Five, 'captain' | 'vice'>>;

/** Until the fan chooses, two lead who can still do most, and did best lately. */
export function leaders(players: string[], chosen: Leaders, { match, state, play }: Board, form: Form | null): Pick<Five, 'captain' | 'vice'> {
  const start = fiveStart(match!, state!, play);
  const left = (name: string) => doing(match!, state!, playerOf(match!, name)!, start).left;
  const best = [...players].sort((a, b) => left(b) - left(a) || (form?.points[b] ?? 0) - (form?.points[a] ?? 0));
  const known = (name?: string) => (name && players.includes(name) ? name : undefined);
  const captain = known(chosen.captain) ?? best.find((name) => name !== chosen.vice) ?? '';
  return { captain, vice: known(chosen.vice) ?? best.find((name) => name !== captain) ?? '' };
}

/** Whoever takes the place of the other one swaps the two. */
export function lead(role: 'captain' | 'vice', name: string, { captain, vice }: Pick<Five, 'captain' | 'vice'>): Pick<Five, 'captain' | 'vice'> {
  if (role === 'captain') return { captain: name, vice: vice === name ? captain : vice };
  return { captain: captain === name ? vice : captain, vice: name };
}
