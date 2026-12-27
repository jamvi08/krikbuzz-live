import type { ApiError } from '../account/session.ts';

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

type Send = (question: string) => Promise<{ answer: string; refused: boolean }>;

/** What this fan has asked since they opened the app. An answer also arrives while they look at another tab. */
export class Questions {
  private list: Question[] = [];
  private nextId = 1;
  private listeners = new Set<() => void>();
  private owner = '';

  constructor(private send: Send) {}

  getList = () => this.list;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** The questions of one fan are not for the next, and those about one match are not for another. */
  belongTo(owner: string) {
    if (owner === this.owner) return;
    this.owner = owner;
    this.change([]);
  }

  /** `again` is the id of the question this one replaces. */
  ask = async (text: string, again?: number) => {
    const id = this.nextId++;
    const waiting: Question = { id, text: text.trim(), answer: null, refused: false, failed: false };
    this.change([...this.list.filter((q) => q.id !== again), waiting].slice(-KEEP));
    let outcome: Partial<Question>;
    try {
      const { answer, refused } = await this.send(waiting.text);
      outcome = { answer, refused };
    } catch (err) {
      outcome = { answer: (err as ApiError).message, failed: true };
    }
    this.change(this.list.map((q) => (q.id === id ? { ...q, ...outcome } : q)));
  };

  private change(list: Question[]) {
    this.list = list;
    for (const listener of this.listeners) listener();
  }
}
