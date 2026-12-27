import { useEffect, useRef } from 'react';
import { NEUTRAL } from './team.ts';
import type { MatchInfo } from './types.ts';

interface Props {
  match: MatchInfo;
  team: string | null;
  /** On the first visit: what to tap at the top of the page to change it later. */
  later?: string;
  /** Gets null if the fan closed it without choosing. */
  onPick: (team: string | null) => void;
}

/** Asks which team the fan is with: once on the first visit, and again whenever they want to change it. */
export function TeamPicker({ match, team, later, onPick }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const sheet = dialog.current!;
    sheet.showModal();
    title.current!.focus(); // not the first team, which would look chosen
    return () => sheet.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="picker"
      aria-labelledby="picker-title"
      onCancel={(event) => {
        event.preventDefault();
        onPick(null);
      }}
      onClick={(event) => event.target === dialog.current && onPick(null)}
    >
      <div className="picker__sheet">
        <h2 id="picker-title" ref={title} tabIndex={-1}>
          Which team are you with?
        </h2>
        <p>
          Fours, sixes and wickets will show as good or bad news for your team.
          {later && ` To change it later, tap ${later} at the top.`}
        </p>
        {match.teams.map(({ id, name, short }) => (
          <button key={id} className="picker__team" type="button" aria-pressed={id === team} onClick={() => onPick(id)}>
            <span>{name}</span>
            <span className="picker__short" aria-hidden="true">
              {short}
            </span>
          </button>
        ))}
        <button className="picker__none" type="button" aria-pressed={team === NEUTRAL} onClick={() => onPick(NEUTRAL)}>
          No team, just watching
        </button>
      </div>
    </dialog>
  );
}

export function TeamRow({ match, team, onChange }: { match: MatchInfo; team: string | null; onChange: () => void }) {
  const name = match.teams.find(({ id }) => id === team)?.name;
  return (
    <section className="setting" aria-labelledby="team-title">
      <div className="setting__row">
        <h3 id="team-title">{name ?? 'Just watching'}</h3>
        <button className="btn" type="button" onClick={onChange} aria-describedby="team-note">
          {name ? 'Change' : 'Pick a team'}
        </button>
      </div>
      <p className="note" id="team-note">
        {name ? 'Your team. Big moments show as good or bad news for them.' : 'Pick a team, and big moments show as good or bad news for them.'}
      </p>
    </section>
  );
}
