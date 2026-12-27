import { choose, LANGUAGES, languages, sample, speaker, useCommentary, voicesIn, type Language } from './commentary.ts';

export function CommentarySetting() {
  const choice = useCommentary();
  const known = languages();
  if (known.length === 0) return null; // nothing is recorded yet
  const voices = choice ? voicesIn(choice.language) : [];
  const voice = voices.find(({ id }) => id === choice?.voice);
  return (
    <section className="setting" aria-labelledby="commentary-title">
      <div className="setting__row">
        <h3 id="commentary-title">Commentary</h3>
        {choice && (
          <button className="btn" type="button" onClick={() => sample(choice)}>
            Listen
          </button>
        )}
      </div>
      <div className="field setting__field">
        <label htmlFor="commentary-language">Language</label>
        <select
          id="commentary-language"
          className="input"
          value={choice?.language ?? 'off'}
          onChange={({ target }) => choose(target.value === 'off' ? null : speaker(target.value as Language, choice?.voice))}
        >
          {known.map((id) => (
            <option key={id} value={id} lang={id}>
              {LANGUAGES[id][0]}
              {id !== 'en' && ` (${LANGUAGES[id][1]})`}
            </option>
          ))}
          <option value="off">No commentary</option>
        </select>
      </div>
      {choice && voices.length > 1 && (
        <fieldset className="seg" aria-label="Voice">
          {voices.map(({ id, name }) => (
            <label key={id}>
              <input type="radio" name="voice" checked={id === choice.voice} onChange={() => choose({ ...choice, voice: id })} />
              <span>{name}</span>
            </label>
          ))}
        </fieldset>
      )}
      <p className="note">
        {voice ? `${voice.name}: ${voice.about}. AI voice by elevenlabs.io.` : 'You only hear the stadium.'} It goes on while you
        look around the app. The speaker at the top turns all sound off.
      </p>
    </section>
  );
}
