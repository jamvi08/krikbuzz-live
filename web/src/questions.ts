import { useCallback, useEffect, useRef, useState } from 'react';
import { request, type ApiError, type User } from './session.ts';

export interface Question {
  id: number;
  text: string;
  /** Null while it is being looked up. */
  answer: string | null;
  /** The match data has no answer to this. */
  refused: boolean;
  /** Something went wrong on the way; asking again may help. */
  failed: boolean;
}

const KEEP = 30;

/** What somebody asked who has to sign in first. It is asked as soon as they have. */
let waiting: string | null = null;
export const waitingQuestion = () => waiting;

function signInFirst(text: string) {
  waiting = text.trim();
  location.hash = '#account';
}

/** Whoever goes on to something else instead of signing in does not want the answer any more. */
function changedTheirMind() {
  if (!/^#(account|signup|forgot|confirm)/.test(location.hash)) waiting = null;
}

/**
 * The questions this fan has asked since they opened the page. They live above the tabs, so
 * an answer still arrives if the fan is looking at the score by then.
 */
export function useQuestions(matchId: string | undefined, user: User | null) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const nextId = useRef(1);
  const signedIn = user !== null;

  const ask = useCallback(
    async (text: string, again?: number): Promise<string> => {
      if (!signedIn) {
        signInFirst(text);
        return '';
      }
      const id = nextId.current++;
      const asked: Question = { id, text: text.trim(), answer: null, refused: false, failed: false };
      setQuestions((list) => [...list.filter((q) => q.id !== again), asked].slice(-KEEP));
      let outcome: { answer: string; refused?: boolean; failed?: boolean };
      try {
        outcome = await request<{ answer: string; refused: boolean }>('POST', `/api/matches/${matchId}/ask`, { question: text });
      } catch (err) {
        if ((err as ApiError).status === 401) signInFirst(text); // their last sign-in has ended
        outcome = { answer: (err as ApiError).message, failed: true };
      }
      setQuestions((list) => list.map((q) => (q.id === id ? { ...q, ...outcome } : q)));
      return outcome.answer;
    },
    [matchId, signedIn],
  );

  useEffect(() => {
    setQuestions([]);
    if (!user) {
      window.addEventListener('hashchange', changedTheirMind);
      return () => window.removeEventListener('hashchange', changedTheirMind);
    }
    if (!matchId || !waiting) return;
    const text = waiting;
    waiting = null;
    void ask(text);
  }, [user?.id, matchId]);
  return { questions, ask };
}
