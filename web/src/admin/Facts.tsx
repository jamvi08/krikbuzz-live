import type { Fact } from '../players.ts';

/** One more line than there is something in, to write in. */
const withRoom = (facts: Fact[]) => (facts.length < 12 && facts.every(({ label, value }) => label || value) ? [...facts, { label: '', value: '' }] : facts);

/** Details with a name of their own, on the page of a player or a team. `example` shows what fits. */
export function Facts({ facts, legend, example, onChange }: { facts: Fact[]; legend: string; example: Fact; onChange: (facts: Fact[]) => void }) {
  const lines = withRoom(facts);
  const set = (i: number, change: Partial<Fact>) => onChange(lines.map((fact, at) => (at === i ? { ...fact, ...change } : fact)));
  return (
    <fieldset className="more">
      <legend>{legend}</legend>
      {lines.map(({ label, value }, i) => (
        <div className="more__line" key={i}>
          <input className="input" aria-label={`Detail ${i + 1}: what it is`} placeholder={example.label} maxLength={30} value={label} onChange={({ target }) => set(i, { label: target.value })} autoComplete="off" />
          <input className="input" aria-label={`Detail ${i + 1}: ${label || 'the answer'}`} placeholder={example.value} maxLength={80} value={value} onChange={({ target }) => set(i, { value: target.value })} autoComplete="off" />
          <button className="squad__out" type="button" aria-label={`Leave out ${label || `detail ${i + 1}`}`} disabled={!label && !value} onClick={() => onChange(lines.filter((_, at) => at !== i))}>
            <span aria-hidden="true" />
          </button>
        </div>
      ))}
    </fieldset>
  );
}
