import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Composer, toBottom } from './Composer.tsx';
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
  const send = async (text: string) => {
    try {
      const { message } = await request<{ message: ChatMessage }>('POST', `/api/matches/${match.id}/chat`, { text });
      onSent(message);
    } catch (err) {
      if ((err as ApiError).status === 401) location.hash = '#account'; // their last sign-in has ended
      throw err;
    }
  };
  return (
    <div className="talk">
      <h1>Fan chat</h1>
      <Messages chat={chat} userId={user?.id} />
      <div className="composer">
        {user ? (
          <Composer label="Message" max={280} action="Send" busyAction="Sending" empty="Write a message first." submit={send} />
        ) : (
          <a className="btn btn--primary" href="#account">
            Sign in to chat
          </a>
        )}
      </div>
    </div>
  );
}

function Messages({ chat, userId }: { chat: ChatMessage[]; userId?: string }) {
  // Follow the conversation, unless the fan has scrolled up to read.
  const following = useRef(true);
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    let y = window.scrollY;
    const look = () => {
      // Only a move up means the fan is reading. Being short of the end does not: a new
      // message may have made the page longer a moment ago.
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;
      if (atEnd) following.current = true;
      else if (window.scrollY < y) following.current = false;
      if (following.current) setUnread(0);
      y = window.scrollY;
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
