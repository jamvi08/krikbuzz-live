import { useCallback, useEffect, useRef, useState } from 'react';
import { nextOver } from './predictions.ts';
import { currentInnings, oversText, plural } from './scoring.ts';
import { request, type User } from './session.ts';
import type { Ball, MatchInfo, MatchState, MatchStatus, OverId, Player } from './types.ts';

/** My Five: pick five players, and earn what they do from the next over on. */

export const SIZE = 5;
export const PER_TEAM = 3;
/** A computer player. Only the phone app still has it: on the website, fans play against fans. */
export const RIVAL = 'Krikbot';

export interface Five {
  players: string[];
  /** Earns double. */
  captain: string;
  /** Earns one and a half times as much. */
  vice: string;
}

export interface MyFive extends Five, OverId {
  /** The five of the computer player, see RIVAL. */
  rival: Five;
  /** When the server was asked. Once `base` is known, `standing` says how it is now. */
  points: number;
  rivalPoints: number;
  /** What the players had when it began to count. Null until then, and for a match that is over. */
  base: Record<string, number> | null;
  /** 0 while there is none. */
  rank: number;
  of: number;
}

export const timesOf = ({ captain, vice }: Five, name: string) => (name === captain ? 2 : name === vice ? 1.5 : 1);

/** What one player of a five has earned for it. */
export const earnedBy = (five: Five, name: string, points: MatchState['points'], base: MatchState['points']) =>
  timesOf(five, name) * ((points[name] ?? 0) - (base[name] ?? 0));

export const earned = (five: Five, points: MatchState['points'], base: MatchState['points']) =>
  five.players.reduce((sum, name) => sum + earnedBy(five, name, points, base), 0);

export function standing(five: MyFive, state: MatchState): { mine: number; rival: number } {
  if (five.loop !== state.loop || !five.base) return { mine: five.points, rival: five.rivalPoints };
  return { mine: earned(five, state.points, five.base), rival: earned(five.rival, state.points, five.base) };
}

/** From which over a five counts that is picked now. Null if there is none left. The server decides, by the same rule. */
export function fiveStart(match: MatchInfo, state: MatchState, play: MatchStatus | null): OverId | null {
  const next = nextOver(match, state, play);
  const repeats = play?.repeats ?? true;
  const late = next?.loop === state.loop && next.innings === 2 && next.over > match.overs - Math.floor(match.overs / 4);
  return late && repeats ? { loop: state.loop + 1, innings: 1, over: 1 } : next;
}

/** Whether a ball has been bowled in the over from which it counts, or in a later one. */
export function begun(five: OverId, state: MatchState): boolean {
  const { number, over } = currentInnings(state);
  return five.loop < state.loop || (five.loop === state.loop && over.number > 0 && (number - five.innings || over.number - five.over) >= 0);
}

const overOf = (state: MatchState, play: MatchStatus | null) => state.result !== null || play?.phase === 'finished';

/** The fives of a fan by what they are doing now. */
export function sorted(fives: MyFive[] | null, state: MatchState, play: MatchStatus | null) {
  const over = overOf(state, play);
  return {
    /** Plays, or waits for its first over in this match. */
    now: fives?.find((five) => five.loop === state.loop && !over),
    next: fives?.find((five) => five.loop > state.loop),
    /** The last one whose match is over. */
    done: fives?.find((five) => five.loop < state.loop || (five.loop === state.loop && over)),
  };
}

export interface Doing {
  text: string;
  /** How much this player can still earn: 2 for batting or bowling, 1 for a catch, 0 for nothing. */
  left: 0 | 1 | 2;
  /** On the field with bat or ball at this moment. */
  busy: boolean;
}

/** What a player has done and can still do, for a five that starts in this over. */
export function doing(match: MatchInfo, state: MatchState, player: Player, start: OverId | null): Doing {
  const fresh: Doing = { text: '', left: 2, busy: false };
  if (start && start.loop > state.loop) return fresh;
  const team = match.teams.find(({ players }) => players.includes(player))!;
  const batting = state.innings.find((inn) => inn.batting === team.id);
  const bowling = state.innings.find((inn) => inn.bowling === team.id);
  const bat = batting?.batters.find(({ name }) => name === player.name);
  const bowl = bowling?.bowlers.find(({ name }) => name === player.name);
  const canField = !bowling?.done;
  const quota = Math.floor((match.overs + 4) / 5) * 6;
  const canBowl = Boolean(player.bowls) && canField && (bowl?.balls ?? 0) < quota;
  const canBat = !batting?.done && !bat?.out;
  const said = [
    bat && (bat.out ? `Out for ${bat.runs}` : batting!.done ? `${bat.runs} not out` : `Batting, ${bat.runs} (${bat.balls})`),
    bowl && `${bowl.wickets}/${bowl.runs} in ${oversText(bowl.balls)}`,
  ].filter(Boolean);
  const inPlay = currentInnings(state);
  const busy = !inPlay.done && ([inPlay.striker, inPlay.nonStriker].includes(player.name) || inPlay.over.bowler === player.name);
  if (!bat && canBat && state.innings[0]!.balls) said.push('yet to bat');
  if (!bowl && canBowl && player.role !== 'wk' && bowling) said.push('yet to bowl');
  const text = said.join(', ');
  return { text: text && text[0]!.toUpperCase() + text.slice(1), left: canBat || canBowl ? 2 : canField ? 1 : 0, busy };
}

/** Five at random among those who can still do something, with a captain. For whoever does not want to think. */
export function surprise(match: MatchInfo, state: MatchState, start: OverId | null, random = Math.random): Five {
  const all = match.teams.flatMap((team) => team.players.map((player) => ({ player, team: team.id, order: random() - doing(match, state, player, start).left })));
  const players: string[] = [];
  const from: Record<string, number> = {};
  for (const { player, team } of all.sort((a, b) => a.order - b.order)) {
    if (players.length === SIZE || (from[team] ?? 0) === PER_TEAM) continue;
    from[team] = (from[team] ?? 0) + 1;
    players.push(player.name);
  }
  return { players, captain: players[0]!, vice: players[1]! };
}

/** 49 or 49.5 */
export const number = (points: number) => String(Math.round(points * 10) / 10);
export const signed = (points: number) => `${points < 0 ? '−' : '+'}${number(Math.abs(points))}`;

export function place(rank: number): string {
  const teen = rank % 100 > 10 && rank % 100 < 14;
  return rank + (teen ? 'th' : (['th', 'st', 'nd', 'rd'][rank % 10] ?? 'th'));
}

/** Something one of the five has just done. */
export interface Gain {
  seq: number;
  player: string;
  points: number;
  why: string;
}

function whyOf(ball: Ball, name: string, before: number, after: number): string {
  const { wicket } = ball;
  if (wicket?.player === name) return 'out for nought';
  if (name === ball.batter) {
    for (const mark of [100, 50]) if (after >= mark && before < mark) return `reaches ${mark}`;
    return ball.runsBat === 6 ? 'six' : ball.runsBat === 4 ? 'four' : plural(ball.runsBat, 'run');
  }
  if (wicket && name === ball.bowler && wicket.kind !== 'runout') return wicket.fielder === name ? 'caught and bowled' : 'wicket';
  if (wicket?.fielder === name) return { caught: 'catch', stumped: 'stumping', runout: 'run out' }[wicket.kind as string] ?? 'wicket';
  return ball.legal && ball.runs === 0 ? 'dot ball' : 'maiden over';
}

const runsOf = (state: MatchState, ball: Ball) => state.innings[ball.innings - 1]?.batters.find(({ name }) => name === ball.batter)?.runs ?? 0;

/** What a ball brought a five: `before` and `after` are the scoreboards around it. */
export function gainsOf(five: Five, ball: Ball, before: MatchState, after: MatchState): Gain[] {
  const old = before.loop === after.loop ? before.points : {};
  return five.players
    .map((player) => ({
      seq: ball.seq,
      player,
      points: earnedBy(five, player, after.points, old),
      why: whyOf(ball, player, runsOf(after, ball) - ball.runsBat, runsOf(after, ball)),
    }))
    .filter(({ points }) => points !== 0);
}

/** How the players have done on average in the last few times the match was played. */
export interface Form {
  matches: number;
  points: Record<string, number>;
}

export interface Fives {
  /** Newest first, two at most. Null until loaded, or when nobody is signed in. */
  mine: MyFive[] | null;
  failed: boolean;
  reload: () => void;
  save: (five: Five) => Promise<void>;
  /** What the five did lately, newest first. */
  gains: Gain[];
  form: Form | null;
}

const KEEP_GAINS = 6;

/** The signed-in fan's own fives. `watching`: they are looking at the game. */
export function useFives(match: MatchInfo | null, state: MatchState | null, play: MatchStatus | null, ball: Ball | undefined, user: User | null, watching: boolean): Fives {
  const [mine, setMine] = useState<MyFive[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [gains, setGains] = useState<Gain[]>([]);
  const [form, setForm] = useState<{ loop: number; form: Form } | null>(null);
  const latest = useRef({ mine, failed, call: 0 });
  Object.assign(latest.current, { mine, failed });
  const matchId = match?.id;
  const path = matchId && user ? `/api/matches/${matchId}/five` : null;

  const reload = useCallback(async () => {
    const call = ++latest.current.call; // an answer that arrives after a newer question is ignored
    if (!path) return;
    try {
      const { fives } = await request<{ fives: MyFive[] }>('GET', path);
      if (call !== latest.current.call) return;
      setMine(fives);
      setFailed(false);
    } catch {
      if (call === latest.current.call) setFailed(true);
    }
  }, [path]);

  // A different fan, or nobody: forget what we knew.
  const userId = user?.id;
  useEffect(() => {
    setMine(null);
    setFailed(false);
    setGains([]);
    void reload();
  }, [userId, reload]);

  const before = useRef<MatchState | null>(null);
  useEffect(() => {
    if (!state) return;
    const last = before.current;
    before.current = state;
    if (!last || !latest.current.mine) return;
    const next = ball && ball.seq === state.seq && state.seq === last.seq + 1 ? ball : null;
    // The first ball of its first over: from here on it counts.
    const starts = latest.current.mine.find((five) => five.loop === state.loop && !five.base && begun(five, state) && !begun(five, last));
    if (starts && next) {
      const base = last.loop === state.loop ? last.points : {};
      setMine((known) => known?.map((five) => (five.loop === state.loop ? { ...five, base } : five)) ?? null);
    } else if (latest.current.mine.some((five) => five.loop === state.loop && !five.base && begun(five, state))) {
      void reload(); // we were away when it began
    }
    const playing = latest.current.mine.find((five) => five.loop === state.loop && begun(five, state));
    if (last.loop !== state.loop) setGains([]);
    if (!playing || !next) return;
    const fresh = gainsOf(playing, next, last, state);
    if (fresh.length) setGains((known) => [...fresh.toSorted((a, b) => b.points - a.points), ...known].slice(0, KEEP_GAINS));
  }, [state?.seq]);

  // At the end of an over ask how we stand among the others, and at the end of the match how it went.
  const inn = state && currentInnings(state);
  const overs = inn ? `${state.loop}.${inn.number}.${inn.overRuns.length}` : '';
  const over = state && overOf(state, play);
  useEffect(() => {
    if (latest.current.failed || (latest.current.mine?.length && (watching || over))) void reload();
  }, [overs, over, watching, reload]);
  useEffect(() => {
    if (state && latest.current.mine?.length) void reload();
  }, [state?.loop]);

  // How the players did lately is only for whoever is picking.
  const loop = state?.loop;
  useEffect(() => {
    if (!watching || !matchId || loop === undefined || form?.loop === loop) return;
    let gone = false;
    request<Form>('GET', `/api/matches/${matchId}/form`).then(
      (known) => gone || setForm({ loop, form: known }),
      () => {}, // one can pick without it
    );
    return () => void (gone = true);
  }, [watching, matchId, loop]);

  const save = async (five: Five) => {
    try {
      const { five: saved } = await request<{ five: MyFive }>('POST', path!, five);
      setMine((known) => [saved, ...(known ?? []).filter((other) => other.loop !== saved.loop)]);
    } catch (err) {
      void reload(); // a refusal can mean that they picked on another phone
      throw err;
    }
  };
  return { mine, failed, reload, save, gains, form: form?.form ?? null };
}

/** The name of the team that a player is in, in short. */
export const sideOf = (match: MatchInfo, name: string) => match.teams.find(({ players }) => players.some((p) => p.name === name))?.short ?? '';
export const playerOf = (match: MatchInfo, name: string): Player | undefined => match.teams.flatMap(({ players }) => players).find((p) => p.name === name);
