import type { MouseEvent } from 'react';
import { matchLink, when } from './matches.ts';
import { plural } from './scoring.ts';
import type { MatchSummary, Phase } from './types.ts';

const SECTIONS: [title: string, phases: Phase[]][] = [
  ['Live now', ['live', 'paused']],
  ['Coming up', ['upcoming']],
  ['Finished', ['finished']],
];

interface Props {
  matches: MatchSummary[] | null;
  failed: boolean;
  retry: () => void;
  /** The id of the match this fan is watching. */
  watching: string;
  onWatch: (id: string) => void;
}

/** Every match there is, to choose the one to watch. */
export function MatchesScreen({ matches, failed, retry, watching, onWatch }: Props) {
  if (!matches) {
    return failed ? (
      <section className="notice" role="alert">
        <h1>We can’t load the matches</h1>
        <p>Check your connection, then try again.</p>
        <button className="btn" type="button" onClick={retry}>
          Try again
        </button>
      </section>
    ) : (
      <div role="status">
        <p className="visually-hidden">Loading the matches</p>
        <div className="skel skel--row" />
        <div className="skel skel--row" />
        <div className="skel skel--row" />
      </div>
    );
  }
  const early = (a: MatchSummary, b: MatchSummary) => (a.startsAt ?? '9').localeCompare(b.startsAt ?? '9'); // without a time: at the end
  return (
    <div className="matches">
      <h1>Matches</h1>
      <p className="lede">{matches.length ? 'Pick the one you want to watch.' : 'There is no match at the moment. Look again later.'}</p>
      {SECTIONS.map(([title, phases]) => {
        const here = matches.filter(({ status }) => phases.includes(status));
        if (phases[0] === 'upcoming') here.sort(early);
        return (
          here.length > 0 && (
            <section className="block" key={title} aria-label={title}>
              <h2>{title}</h2>
              <ul className="fixtures">
                {here.map((match) => (
                  <Fixture key={match.id} match={match} watching={match.id === watching} onWatch={onWatch} />
                ))}
              </ul>
            </section>
          )
        );
      })}
    </div>
  );
}

function Fixture({ match, watching, onWatch }: { match: MatchSummary; watching: boolean; onWatch: Props['onWatch'] }) {
  const watch = (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return; // in a tab of its own
    event.preventDefault();
    onWatch(match.id);
  };
  return (
    <li>
      <a className="fixture" href={matchLink(match.id)} onClick={watch} aria-current={watching || undefined}>
        <span className="fixture__title">{heading(match)}</span>
        <TeamScores match={match} />
        <span className="fixture__foot">
          <span>{standing(match)}</span>
          {watching && <span className="fixture__here">Watching</span>}
        </span>
      </a>
    </li>
  );
}

/** What to write above the teams. Most matches are only named after them, and that would say it twice. */
export function heading({ title, teams: [one, two], overs, venue }: MatchSummary): string {
  return title === `${one.name} vs ${two.name}` ? `${plural(overs, 'over')} a side, ${venue}` : title;
}

/** Both teams, each with what they scored. */
export function TeamScores({ match: { teams, score, first, status } }: { match: MatchSummary }) {
  return teams.map(({ id, name }) => {
    const line = [score, first].find((one) => one?.batting === id && (one.balls > 0 || one.runs > 0 || status !== 'upcoming'));
    return (
      <span className="fixture__team" key={id}>
        <span>{name}</span>{' '}
        {line && (
          <span className="fixture__score">
            {line.runs}/{line.wickets} <small>({line.overs})</small>
          </span>
        )}
      </span>
    );
  });
}

/** What there is to say about it: when it starts, what stopped it, or how it stands. */
export function standing({ status, startsAt, note, result, score, first, overs, teams }: MatchSummary): string {
  if (result) return result;
  if (status === 'upcoming') return [startsAt ? `Starts ${when(startsAt)}` : 'Starts soon', note].filter(Boolean).join('. ');
  if (status === 'paused') return note ? `Paused: ${note}` : 'Play is paused';
  if (status === 'finished') return note || 'Ended early';
  if (first) return `Need ${first.runs + 1 - score.runs} from ${plural(overs * 6 - score.balls, 'ball')}`;
  return note || `${teams.find(({ id }) => id === score.batting)!.name} are batting first`;
}
