import { oversText, runRate, teamById } from './scoring.ts';
import type { BatterLine, BowlerLine, MatchInfo, MatchState } from './types.ts';

export function Batters({ lines, striker, showOut }: { lines: BatterLine[]; striker?: string | null; showOut?: boolean }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th scope="col">Batter</th>
          <th scope="col"><abbr title="Runs">R</abbr></th>
          <th scope="col"><abbr title="Balls">B</abbr></th>
          <th scope="col"><abbr title="Fours">4s</abbr></th>
          <th scope="col"><abbr title="Sixes">6s</abbr></th>
          <th scope="col"><abbr title="Strike rate">SR</abbr></th>
        </tr>
      </thead>
      <tbody>
        {lines.map((b) => (
          <tr key={b.name}>
            <th scope="row">
              {b.name}
              {b.name === striker && (
                <>
                  <span aria-hidden="true">*</span>
                  <span className="visually-hidden">, on strike</span>
                </>
              )}
              {showOut && <small>{b.out ? howOut(b.out) : 'not out'}</small>}
            </th>
            <td>{b.runs}</td>
            <td>{b.balls}</td>
            <td>{b.fours}</td>
            <td>{b.sixes}</td>
            <td>{(b.balls ? (b.runs * 100) / b.balls : 0).toFixed(1)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function howOut({ kind, bowler, fielder }: NonNullable<BatterLine['out']>) {
  switch (kind) {
    case 'caught':
      return `c ${fielder} b ${bowler}`;
    case 'stumped':
      return `st ${fielder} b ${bowler}`;
    case 'runout':
      return `run out (${fielder})`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'bowled':
      return `b ${bowler}`;
  }
}

export function Bowlers({ lines }: { lines: BowlerLine[] }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th scope="col">Bowler</th>
          <th scope="col"><abbr title="Overs">O</abbr></th>
          <th scope="col"><abbr title="Maidens">M</abbr></th>
          <th scope="col"><abbr title="Runs">R</abbr></th>
          <th scope="col"><abbr title="Wickets">W</abbr></th>
          <th scope="col"><abbr title="Economy">Econ</abbr></th>
        </tr>
      </thead>
      <tbody>
        {lines.map((b) => (
          <tr key={b.name}>
            <th scope="row">{b.name}</th>
            <td>{oversText(b.balls)}</td>
            <td>{b.maidens}</td>
            <td>{b.runs}</td>
            <td>{b.wickets}</td>
            <td>{runRate(b.runs, b.balls).toFixed(2)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** `open`: the match is over, and this is what is left to read. */
export function Scorecard({ match, state, open = false }: { match: MatchInfo; state: MatchState; open?: boolean }) {
  return (
    <section className="block" aria-labelledby="card-title">
      <h2 id="card-title">Scorecard</h2>
      {state.innings.map((inn) => {
        const { wide, noball, bye, legbye } = inn.extras;
        return (
          <details className="card" key={`${state.loop}-${inn.number}-${open}`} open={open}>
            <summary>
              {teamById(match, inn.batting).name}
              <span className="card__score">
                {inn.runs}/{inn.wickets} ({oversText(inn.balls)})
              </span>
            </summary>
            <Batters lines={inn.batters} striker={inn.done ? null : inn.striker} showOut />
            <p className="note">
              Extras {wide + noball + bye + legbye}: wides {wide}, no-balls {noball}, byes {bye}, leg-byes {legbye}
            </p>
            <Bowlers lines={inn.bowlers} />
          </details>
        );
      })}
    </section>
  );
}
