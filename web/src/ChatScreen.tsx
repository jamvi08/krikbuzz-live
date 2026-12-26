import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { LiveView } from './live.ts';
import { Waiting } from './LiveScreen.tsx';
import { plural } from './scoring.ts';
import { request, type ApiError, type User } from './session.ts';
import type { ChatMessage } from './types.ts';

interface Props {
  view: LiveView;
  retry: () => void;
  user: User | null;
  onSent: (message: ChatMessage) => void;
}

export function ChatScreen({ view, retry, user, onSent }: Props) {
  const { match, chat } = view;
  if (!match || !chat) return <Waiting failures={view.failures} retry={retry} what="the chat" />;
  return (
    <div className="chat">
      <h1>Fan chat</h1>
      <Messages chat={chat} userId={user?.id} />
      <div className="composer">
        {user ? (
          <Composer matchId={match.id} onSent={onSent} />
        ) : (
          <a className="btn btn--primary" href="#account">
            Sign in to chat
          </a>
        )}
      </div>
    </div>
  );
}

const toBottom = () => window.scrollTo(0, document.documentElement.scrollHeight);

function Messages({ chat, userId }: { chat: ChatMessage[]; userId?: string }) {
  // Follow the conversation, unless the fan has scrolled up to read.
  const following = useRef(true);
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    const look = () => {
      following.current = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
      if (following.current) setUnread(0);
    };
    window.addEventListener('scroll', look, { passive: true });
    // The page grows with every message, and when an error appears under the message box.
    const grown = new ResizeObserver(() => following.current && toBottom());
    grown.observe(document.body);
    return () => {
      window.removeEventListener('scroll', look);
      grown.disconnect();
    };
  }, []);

  const last = chat.at(-1);
  const seen = useRef(0);
  useLayoutEffect(() => {
    if (!last) return;
    const fresh = chat.filter((m) => m.id > seen.current).length;
    const first = seen.current === 0;
    seen.current = last.id;
    if (first || last.userId === userId) {
      following.current = true;
      setUnread(0);
      toBottom();
    } else if (!following.current) setUnread((n) => n + fresh);
  }, [chat, last, userId]);

  return (
    <>
      {chat.length === 0 && <p className="note">No messages yet. Be the first to say something about this match.</p>}
      <div role="log" aria-label="Messages">
        <ol>
          {chat.map((m) => (
            <li key={m.id} className={m.userId === userId ? 'msg msg--you' : 'msg'}>
              <p className="msg__who">
                {m.userId === userId ? 'You' : m.name}{' '}
                <time dateTime={m.ts}>{new Date(m.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
              </p>
              <p>{m.text}</p>
            </li>
          ))}
        </ol>
      </div>
      {unread > 0 && (
        <button className="btn unread" type="button" onClick={toBottom}>
          {plural(unread, 'new message')}
        </button>
      )}
    </>
  );
}

const MAX = 280;

function Composer({ matchId, onSent }: { matchId: string; onSent: Props['onSent'] }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    input.current!.focus(); // also after a tap on Send, so the keyboard stays open
    if (!text.trim()) return setError('Write a message first.');
    setBusy(true);
    setError('');
    try {
      const { message } = await request<{ message: ChatMessage }>('POST', `/api/matches/${matchId}/chat`, { text });
      setText('');
      onSent(message);
    } catch (err) {
      setError((err as ApiError).message);
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} noValidate aria-busy={busy}>
      <label htmlFor="message">
        Message {text.length > MAX - 50 && <span className="composer__left">{plural(MAX - text.length, 'character')} left</span>}
      </label>
      <div className="composer__row">
        <input
          ref={input}
          className="input"
          id="message"
          type="text"
          autoComplete="off"
          enterKeyHint="send"
          maxLength={MAX}
          value={text}
          readOnly={busy}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'message-error' : undefined}
          onChange={(event) => {
            setText(event.target.value);
            setError('');
          }}
        />
        <button className="btn btn--primary" type="submit" aria-disabled={busy}>
          {busy ? 'Sending' : 'Send'}
        </button>
      </div>
      <p className="form__error" id="message-error" role="alert">
        {error}
      </p>
    </form>
  );
}
