export type Extra = 'wide' | 'noball' | 'bye' | 'legbye';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped';

/** Player names are unique within a match, so the name doubles as the id. */
export interface Player {
  name: string;
  role: 'bat' | 'wk' | 'all' | 'bowl';
  bowls?: 'pace' | 'spin';
}

export interface Team {
  id: string;
  name: string;
  short: string;
  /** In batting order. */
  players: Player[];
}

export interface MatchInfo {
  id: string;
  title: string;
  venue: string;
  overs: number;
  teams: [Team, Team];
}

export interface Ball {
  type: 'ball';
  matchId: string;
  /** Increases by exactly 1 per delivery and never resets, even when the match loops. */
  seq: number;
  /** Which replay of the match this is. Starts at 1. */
  loop: number;
  innings: 1 | 2;
  /** 1-based: the first over of an innings is over 1. */
  over: number;
  /** 1-6. A wide or no-ball carries the number of the legal ball it delayed. */
  ball: number;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBat: number;
  extras: number;
  extra: Extra | null;
  /** runsBat + extras */
  runs: number;
  legal: boolean;
  wicket: { kind: WicketKind; player: string; fielder: string | null } | null;
  shot: string | null;
  zone: string | null;
  length: string;
  speed: number;
  /** Team score after this ball. */
  score: { runs: number; wickets: number; overs: string };
  ts: string;
}

export interface BatterLine {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: { kind: WicketKind; bowler: string; fielder: string | null } | null;
}

export interface BowlerLine {
  name: string;
  balls: number;
  runs: number;
  wickets: number;
  maidens: number;
}

export interface Innings {
  number: 1 | 2;
  batting: string;
  bowling: string;
  runs: number;
  wickets: number;
  /** Legal balls only. */
  balls: number;
  extras: Record<Extra, number>;
  batters: BatterLine[];
  bowlers: BowlerLine[];
  striker: string | null;
  nonStriker: string | null;
  freeHit: boolean;
  /** The over in progress, or the last one bowled if a new one has not started. */
  over: { number: number; bowler: string | null; runs: number; conceded: number; balls: string[] };
  /** Total runs in each finished over; index 0 is over 1. */
  overRuns: number[];
  fallOfWickets: { wicket: number; runs: number; overs: string; player: string }[];
  partnership: { runs: number; balls: number };
  target: number | null;
  done: boolean;
}

export interface MatchState {
  matchId: string;
  loop: number;
  /** seq of the last ball applied. */
  seq: number;
  innings: Innings[];
  result: string | null;
}

/** One over, even though the match repeats. */
export interface OverId {
  loop: number;
  innings: 1 | 2;
  over: number;
}

/** One line of the leaderboard. Fans with equal points share a rank. */
export interface Standing {
  rank: number;
  userId: string;
  name: string;
  points: number;
}

export interface ChatMessage {
  type: 'chat';
  /** Goes up with every message, but can skip numbers. */
  id: number;
  matchId: string;
  userId: string;
  name: string;
  text: string;
  ts: string;
}

/** One line about one ball. It comes after the ball: at once, or a few seconds later when the AI writes it live. */
export interface CommentaryLine {
  type: 'commentary';
  matchId: string;
  /** The ball it is about. */
  seq: number;
  text: string;
  live: boolean;
}

export interface InningsSummary {
  type: 'summary';
  matchId: string;
  /** The last ball of the innings. */
  seq: number;
  loop: number;
  innings: 1 | 2;
  team: string;
  score: string;
  text: string;
  /** Always three. */
  highlights: string[];
  /** The AI, or the code if the AI could not. */
  by: 'ai' | 'code';
}

export type ServerMessage =
  | Ball
  /** What was written about the last balls and innings, oldest first, sent on joining. */
  | { type: 'commentary-history'; lines: CommentaryLine[]; summaries: InningsSummary[] }
  | CommentaryLine
  | InningsSummary
  /** The top of the leaderboard, sent on joining and whenever it changes. */
  | { type: 'leaderboard'; matchId: string; leaderboard: Standing[] }
  /** The end of the conversation, oldest first, sent on joining. New messages follow one by one. */
  | { type: 'chat-history'; messages: ChatMessage[] }
  | ChatMessage
  | { type: 'snapshot'; match: MatchInfo; state: MatchState; recent: Ball[] }
  /** Replay is finished; everything after this is live. */
  | { type: 'ready'; seq: number };
