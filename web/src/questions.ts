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

/**
 * The questions this fan has asked since they opened the page. They live above the tabs, so
 * an answer still arrives if the fan is looking at the score by then.
 */
export function useQuestions(matchId: string | undefined, user: User | null) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const nextId = useRef(1);
  useEffect(() => setQuestions([]), [user?.id]);

  const ask = useCallback(
    async (text: string, again?: number): Promise<string> => {
      const id = nextId.current++;
      const waiting: Question = { id, text: text.trim(), answer: null, refused: false, failed: false };
      setQuestions((list) => [...list.filter((q) => q.id !== again), waiting].slice(-KEEP));
      let outcome: { answer: string; refused?: boolean; failed?: boolean };
      try {
        outcome = await request<{ answer: string; refused: boolean }>('POST', `/api/matches/${matchId}/ask`, { question: text });
      } catch (err) {
        outcome = { answer: (err as ApiError).message, failed: true };
      }
      setQuestions((list) => list.map((q) => (q.id === id ? { ...q, ...outcome } : q)));
      return outcome.answer;
    },
    [matchId],
  );
  return { questions, ask };
}
