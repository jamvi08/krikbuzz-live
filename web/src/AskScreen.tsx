import { useLayoutEffect } from 'react';
import { Composer, toBottom } from './Composer.tsx';
import type { LiveView } from './live.ts';
import { Waiting } from './LiveScreen.tsx';
import type { Question } from './questions.ts';
import type { User } from './session.ts';
import { speak } from './voice.ts';

interface Props {
  view: LiveView;
  retry: () => void;
  user: User | null;
  questions: Question[];
  /** Resolves to the answer. `again` is the id of the question this one replaces. */
  ask: (text: string, again?: number) => Promise<string>;
}

export function AskScreen({ view, retry, user, questions, ask }: Props) {
  // Keep the last answer in view, just above the box.
  useLayoutEffect(() => {
    if (questions.length > 0) toBottom();
    else window.scrollTo(0, 0);
  }, [questions]);

  if (!view.match || !view.state) return <Waiting failures={view.failures} retry={retry} />;
  const examples = [
    'Who is the top scorer?',
    view.state.innings.length > 1 ? 'What is the required rate?' : 'What is the run rate?',
    'How did the last wicket fall?',
  ];
  return (
    <div className="talk">
      <h1>Ask the match</h1>
      <p className="lede">Answers come only from this match’s scorecard. The AI reads your question, and never makes up a number.</p>
      {user ? (
        <ul className="examples" aria-label="Questions to try">
          {examples.map((text) => (
            <li key={text}>
              <button className="pill" type="button" onClick={() => void ask(text)}>
                {text}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="note">For example: {examples.join(' ')}</p>
      )}
      <div role="log" aria-label="Questions and answers">
        <ol>
          {questions.map((q) => (
            <li key={q.id} className={q.answer === null || q.refused || q.failed ? 'qa qa--quiet' : 'qa'}>
              <p className="qa__q">{q.text}</p>
              <p className="qa__a">{q.answer ?? 'Looking at the scorecard'}</p>
              {q.failed && (
                <button className="pill" type="button" onClick={() => void ask(q.text, q.id)}>
                  Ask again
                </button>
              )}
            </li>
          ))}
        </ol>
      </div>
      <div className="composer">
        {user ? (
          <Composer
            label="Your question"
            max={200}
            action="Ask"
            busyAction="Ask"
            empty="Write a question first."
            submit={async (text) => void ask(text)}
            onVoice={async (text) => speak(await ask(text))}
          />
        ) : (
          <a className="btn btn--primary" href="#account">
            Sign in to ask
          </a>
        )}
      </div>
    </div>
  );
}
