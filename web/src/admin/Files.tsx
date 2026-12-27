import { useRef, useState } from 'react';
import { plural } from '../scoring.ts';
import { getFile, sendFile, type Report } from './api.ts';
import { useAction } from './parts.tsx';

/** The columns of both kinds of file: what they are called, and what goes in there. */
const COLUMNS: Record<Report['kind'], [name: string, what: string][]> = {
  players: [
    ['team', 'Needed. A team that is new gets added.'],
    ['name', 'Needed. If the team has this player already, the line changes them.'],
    ['role', 'batter, wicket-keeper, all-rounder or bowler. Needed for a new player.'],
    ['bowls', 'pace, spin or no'],
    ['shirt', '7'],
    ['born', '1998-04-23 or 23/04/1998'],
    ['from', 'Madurai'],
    ['bats', 'right or left'],
    ['style', 'Right-arm off break'],
    ['about', 'A few sentences'],
    ['short', 'The short name of a new team, such as KAV'],
    ['anything else', 'Shows on the page of the player under the name of the column, such as Nickname'],
  ],
  scores: [
    ['date', 'Needed. 2025-11-30 or 30/11/2025'],
    ['player', 'Needed. Somebody who is in a team already.'],
    ['match', 'Village Cup final. This or “against” is needed.'],
    ['against', 'The other team'],
    ['team', 'Only if two players have the same name'],
    ['result', 'Won by 5 wickets'],
    ['runs', '45, or 45* for not out. Empty if they did not bat.'],
    ['balls, fours, sixes', 'Numbers'],
    ['out', 'bowled, c Rao b Sen, not out'],
    ['overs', '4, or 3.2 for three overs and two balls. Empty if they did not bowl.'],
    ['maidens, conceded, wickets', 'Numbers. Conceded is the runs off their bowling.'],
    ['catches, stumpings, runouts', 'Numbers'],
  ],
};
const NAMES: Record<Report['kind'], string> = { players: 'Players', scores: 'Past scores' };

/** Many players, or many past scores, in one go. */
export function Files({ say }: { say: (text: string) => void }) {
  const [picked, setPicked] = useState<{ file: File; report: Report } | null>(null);
  const { busy, error, setError, run } = useAction();
  const input = useRef<HTMLInputElement>(null);

  const check = (file: File) =>
    run(async () => {
      setPicked(null);
      // Read now, so that what is saved is what was checked.
      const copy = new File([await file.arrayBuffer().catch(() => Promise.reject(new Error('That file cannot be read. Choose it again.')))], file.name, { type: 'text/csv' });
      setPicked({ file: copy, report: await sendFile(copy, false) });
    });
  const save = () =>
    run(async () => {
      const report = await sendFile(picked!.file, true);
      setPicked({ file: picked!.file, report });
      if (report.saved) say('The file is saved');
    });
  const get = (kind: Report['kind']) =>
    run(async () => {
      const url = URL.createObjectURL(await getFile(kind));
      const link = document.createElement('a');
      link.href = url;
      link.download = `krikbuzz-${kind}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });

  return (
    <div className="setup setup--one">
      <a className="back" href="#admin/teams">
        All teams
      </a>
      <h1>Upload a CSV file</h1>
      <p className="lede">Many players at once, or what they scored in the past. Excel, Google Sheets and Numbers can all save as CSV.</p>

      <section className="setup__part" aria-labelledby="part-upload">
        <h2 id="part-upload">Your file</h2>
        <p>First you see what would happen. Nothing is saved until you say so.</p>
        <div className="row">
          <button
            className={picked ? 'btn' : 'btn btn--primary'}
            type="button"
            aria-disabled={busy}
            onClick={() => {
              if (busy) return;
              setError('');
              input.current!.click();
            }}
          >
            {busy && !picked ? 'Checking' : picked ? 'Choose another file' : 'Choose a file'}
          </button>
        </div>
        <input
          ref={input}
          type="file"
          accept=".csv,.tsv,.txt,text/csv,text/plain,text/tab-separated-values,application/vnd.ms-excel"
          hidden
          aria-label="CSV file"
          onChange={({ target }) => {
            const file = target.files?.[0];
            target.value = ''; // so that the same one can be chosen again, corrected
            if (file) void check(file);
          }}
        />
        <p className="form__error" role="alert">
          {error}
        </p>
        <div role="status">{picked && <Result name={picked.file.name} report={picked.report} busy={busy} onSave={() => void save()} />}</div>
      </section>

      <section className="setup__part" aria-labelledby="part-columns">
        <h2 id="part-columns">What goes in there</h2>
        <p>The first line names the columns, in any order. Download a file, change it, and upload it again: it has everything there is now.</p>
        {(['players', 'scores'] as const).map((kind) => (
          <div key={kind}>
            <details className="card">
              <summary>Columns for {NAMES[kind].toLowerCase()}</summary>
              <dl className="columns">
                {COLUMNS[kind].map(([name, what]) => (
                  <div key={name}>
                    <dt>{name}</dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
              {kind === 'players' && <p className="note">An empty cell changes nothing. A dash (-) takes away what is there.</p>}
            </details>
            <button className="linklike" type="button" onClick={() => void get(kind)}>
              Download {NAMES[kind].toLowerCase()}
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}

const SHOWN = 20;

/** What a file does, in sentences. */
export function told({ kind, added, changed, same, newTeams, extra, ignored }: Report): string[] {
  const thing = kind === 'players' ? 'player' : 'score';
  const parts = [added > 0 && `${plural(added, `new ${thing}`)}`, changed > 0 && `${changed} changed`, same > 0 && `${same} the same as before`].filter(Boolean);
  return [
    parts.join(', '),
    newTeams.length > 0 && `New ${newTeams.length === 1 ? 'team' : 'teams'}: ${newTeams.join(', ')}`,
    extra.length > 0 && `Shown as details of their own: ${extra.join(', ')}`,
    ignored.length > 0 && `We do not know these columns, so they are left out: ${ignored.join(', ')}`,
  ].filter((line): line is string => Boolean(line));
}

function Result({ name, report, busy, onSave }: { name: string; report: Report; busy: boolean; onSave: () => void }) {
  const { problems, saved, added, changed, kind } = report;
  if (problems.length > 0) {
    return (
      <div className="sure">
        <h3>{plural(problems.length, 'problem')} in {name}</h3>
        <p>Nothing is saved. Correct the file, save it and choose it again.</p>
        <ol className="problems">
          {problems.slice(0, SHOWN).map(({ line, text }, i) => (
            <li key={i}>
              <strong>Line {line}</strong> {text}
            </li>
          ))}
        </ol>
        {problems.length > SHOWN && <p>And {problems.length - SHOWN} more.</p>}
      </div>
    );
  }
  return (
    <div className="sure">
      <h3>{saved ? 'Saved' : `${NAMES[kind]} in ${name}`}</h3>
      {told(report).map((line) => (
        <p key={line}>{line}</p>
      ))}
      <div className="row">
        {saved || added + changed === 0 ? (
          <a className="btn" href="#admin/teams">
            See the teams
          </a>
        ) : (
          <button className="btn btn--primary" type="button" aria-disabled={busy} onClick={onSave}>
            {busy ? 'Saving' : 'Save all of it'}
          </button>
        )}
      </div>
    </div>
  );
}
