import { LiveMatch, type LiveView } from '@web/live.ts';
import type { MatchInfo, MatchState } from '@web/types.ts';
import { PHASES } from '../matches/words.ts';

/** A scoreboard as it was when this phone last saw it. */
export interface SavedMatch extends Pick<LiveView, 'play' | 'balls' | 'lines' | 'summary' | 'lastResult'> {
  match: MatchInfo;
  state: MatchState;
}

/** What the screens read. */
export interface Board extends LiveView {
  /** The match that the app follows, whether or not it has come yet. */
  id: string;
  /** The scoreboard is the saved one: the live match has not come yet. */
  saved: boolean;
  /** The phone itself says that it has no network. */
  offline: boolean;
  /** Balls arrive the moment they are bowled. */
  linked: boolean;
}

export interface StoreOptions {
  matchId: string;
  url: (matchId: string, since: number | null) => string;
  WebSocket: typeof WebSocket;
  saved?: SavedMatch | null;
  /**
   * The scoreboard of this moment from a plain request, which is there well before a new WebSocket:
   * Cloudflare takes a second or two to open one.
   */
  quick?: (matchId: string) => Promise<SavedMatch>;
  staleMs?: number;
  backoffMs?: number;
}

/**
 * The one match this app follows, outside React. It runs the website's LiveMatch, and adds what
 * a phone needs: a saved scoreboard to start with, no connection while nobody is looking or while
 * there is no network, and a way to another match.
 */
export class MatchStore {
  private live: LiveMatch;
  private board: Board;
  private listeners = new Set<() => void>();
  private awake = false;
  private online = true;
  private running = false;
  private linked = false;
  private matchId: string;
  private saved: SavedMatch | null;
  /** `saved` has just come from the server. */
  private fresh = false;
  private unfollow = () => {};

  constructor(private opts: StoreOptions) {
    this.matchId = opts.matchId;
    this.saved = opts.saved ?? null;
    this.live = this.follow();
    this.board = this.look();
  }

  private follow() {
    const { matchId, opts } = this;
    const store = this;
    // LiveMatch does not say when a connection it took up again has caught up. The server does.
    class Watched extends opts.WebSocket {
      constructor(url: string | URL) {
        super(url);
        this.addEventListener('message', ({ data }) => {
          if (store.live === live && typeof data === 'string' && data.includes('"type":"ready"')) store.linked = true;
        });
      }
    }
    const live = new LiveMatch({ ...opts, url: (since) => opts.url(matchId, since), WebSocket: Watched });
    this.unfollow = live.subscribe(this.changed);
    return live;
  }

  /** Goes to another match. Nothing of the last one stays. */
  watch(matchId: string, saved: SavedMatch | null = null) {
    if (matchId === this.matchId) return;
    this.unfollow();
    this.live.stop();
    this.matchId = matchId;
    this.saved = saved;
    this.running = this.linked = this.fresh = false;
    this.live = this.follow();
    if (this.awake && this.online) this.tend();
    else this.changed();
  }

  getBoard = () => this.board;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** Is anybody looking at the app? */
  setAwake(awake: boolean) {
    this.awake = awake;
    this.tend();
  }

  setOnline(online: boolean) {
    if (online === this.online) return;
    this.online = online;
    this.tend();
    this.changed();
  }

  /** Try at once, instead of when the next try is due. */
  retry = () => {
    if (this.running) this.live.retryNow();
  };

  hear: LiveMatch['hear'] = (message) => this.live.hear(message);

  private tend() {
    const should = this.awake && this.online;
    if (should === this.running) return;
    this.running = should;
    this.linked = this.fresh = false;
    if (should) {
      this.live.start(); // goes on from the last ball it knows
      if (!this.live.getView().state) void this.headStart();
    }
    else this.live.stop();
    this.changed();
  }

  private async headStart() {
    const { live } = this;
    try {
      const now = await this.opts.quick?.(this.matchId);
      if (!now || live !== this.live || live.getView().state) return;
      this.saved = now;
      this.fresh = true;
      this.changed();
    } catch {
      // The WebSocket will tell.
    }
  }

  private look(): Board {
    const view = this.live.getView();
    const saved = view.state ? null : this.saved;
    return {
      ...view,
      ...saved,
      play: view.play ?? saved?.play ?? null,
      id: this.matchId,
      saved: saved !== null && !this.fresh,
      offline: !this.online,
      linked: this.linked && view.status === 'live',
    };
  }

  private changed = () => {
    this.board = this.look();
    for (const listener of this.listeners) listener();
  };
}

/** This scoreboard is not what is happening now, and the fan should know. */
export const isOld = (board: Board) => board.saved || (!board.linked && (board.offline || board.failures >= 3));

export function statusText({ offline, linked, status, play }: Board): string {
  if (offline) return 'Offline';
  if (linked) return PHASES[play?.phase ?? 'live'];
  return status === 'connecting' ? 'Connecting' : 'Reconnecting';
}

/** Gives back the last answer for as long as a new one says the same, so that nothing is drawn again for it. */
export function remember<In, Out>(select: (from: In) => Out, same: (a: Out, b: Out) => boolean): (from: In) => Out {
  let last: { from: In; out: Out } | undefined;
  return (from) => {
    if (last?.from === from) return last.out;
    const out = select(from);
    last = { from, out: last && same(last.out, out) ? last.out : out };
    return last.out;
  };
}

/** The same values one level deep: for small objects and lists of plain values. */
export function shallow<T>(a: T, b: T): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const [keys, others] = [Object.keys(a), Object.keys(b)] as (keyof T)[][];
  return keys!.length === others!.length && keys!.every((key) => Object.is(a[key], b[key]));
}
