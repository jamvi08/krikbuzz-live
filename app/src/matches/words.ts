import { plural } from '@web/scoring.ts';
import type { MatchStatus, MatchSummary, Phase } from '@web/types.ts';

/** What the app says about a match besides its score. The same words as on the website (MatchesScreen.tsx, LiveScreen.tsx). */

export const DEMO = 'demo';

/** How a match is doing, in a word. */
export const PHASES: Record<Phase, string> = { live: 'Live', upcoming: 'Soon', paused: 'Paused', finished: 'Finished', off: 'Off' };

/** "7:30 pm", with the date if that is not today. */
export function when(ts: string): string {
  const at = new Date(ts);
  const time = { hour: 'numeric', minute: '2-digit' } as const;
  const today = at.toDateString() === new Date().toDateString();
  return at.toLocaleString([], today ? time : { day: 'numeric', month: 'short', ...time });
}

/** What the people who run the match have to say, such as why play has stopped. `over`: somebody has won it. */
export function word({ phase, note }: MatchStatus, over: boolean): string {
  if (phase === 'paused') return note ? `Paused: ${note}` : 'Play is paused';
  if (phase === 'finished' && !over) return note || 'The match was ended early.';
  return note;
}

/** What to write above the teams. Most matches are only named after them, and that would say it twice. */
export function heading({ title, teams: [one, two], overs, venue }: MatchSummary): string {
  return title === `${one.name} vs ${two.name}` ? `${plural(overs, 'over')} a side, ${venue}` : title;
}

/** Both teams, each with what they scored so far. */
export const sides = ({ teams, score, first, status }: MatchSummary) =>
  teams.map(({ id, name }) => ({
    name,
    line: [score, first].find((one) => one?.batting === id && (one.balls > 0 || one.runs > 0 || status !== 'upcoming')) ?? null,
  }));

/** What there is to say about it: when it starts, what stopped it, or how it stands. */
export function standing({ status, startsAt, note, result, score, first, overs, teams }: MatchSummary): string {
  if (result) return result;
  if (status === 'upcoming') return [startsAt ? `Starts ${when(startsAt)}` : 'Starts soon', note].filter(Boolean).join('. ');
  if (status === 'paused') return note ? `Paused: ${note}` : 'Play is paused';
  if (status === 'finished') return note || 'Ended early';
  if (first) return `Need ${first.runs + 1 - score.runs} from ${plural(overs * 6 - score.balls, 'ball')}`;
  return note || `${teams.find(({ id }) => id === score.batting)!.name} are batting first`;
}

const SECTIONS: [title: string, phases: Phase[]][] = [
  ['Live now', ['live', 'paused']],
  ['Coming up', ['upcoming']],
  ['Finished', ['finished']],
];

/** The matches in the order a fan looks for them. What has no time yet comes after what has. */
export function sections(list: MatchSummary[]): { title: string; matches: MatchSummary[] }[] {
  const early = (a: MatchSummary, b: MatchSummary) => (a.startsAt ?? '9').localeCompare(b.startsAt ?? '9');
  return SECTIONS.map(([title, phases]) => {
    const matches = list.filter(({ status }) => phases.includes(status));
    return { title, matches: phases[0] === 'upcoming' ? matches.sort(early) : matches };
  }).filter(({ matches }) => matches.length > 0);
}

/** The best match for somebody who did not ask for one: the demo, or else the first that is played. */
export const firstChoice = (list: MatchSummary[]) =>
  (list.find(({ id }) => id === DEMO) ?? list.find(({ status }) => status === 'live') ?? list[0])?.id;
