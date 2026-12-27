import { expect, it } from 'vitest';
import type { Moment } from '@web/moments.ts';
import type { Board } from '@/live/store.ts';
import { watchBalls } from '@/live/moments.ts';
import { FakeServer, info, type Kind } from './play.ts';

function watched(team: string | null = null) {
  const server = new FakeServer();
  const heard: number[] = [];
  const moments: Moment[] = [];
  let tell = () => {};
  let linked = true;
  const board = () => ({ match: info, state: server.state, balls: server.balls.toReversed(), linked }) as Board;
  const start = () =>
    watchBalls(
      { getBoard: board, subscribe: (listener) => ((tell = listener), () => (tell = () => {})) },
      { team: () => team, onBall: ({ seq }) => heard.push(seq), onMoment: (moment) => moments.push(moment) },
    );
  const bowl = (...kinds: Kind[]) => {
    server.bowl(...kinds);
    tell();
  };
  return { start, bowl, heard, moments, link: (on: boolean) => (linked = on) };
}

it('tells of every ball once, and of fours, sixes and wickets as moments', () => {
  const { start, bowl, heard, moments } = watched();
  bowl(6);
  const stop = start();
  bowl(1);
  bowl(4);
  bowl('W');
  expect(heard).toEqual([2, 3, 4]);
  expect(moments.map(({ kind, mood }) => [kind, mood])).toEqual([['four', 'happy'], ['wicket', 'happy']]);
  stop();
  bowl(6);
  expect(heard).toHaveLength(3);
});

it('replays nothing that was missed', () => {
  const { start, bowl, heard, moments, link } = watched();
  start();
  bowl(4); // the first ball this phone sees
  bowl(4, 6); // two at once
  link(false);
  bowl(6); // caught up on, not live
  link(true);
  expect(heard).toEqual([]);
  bowl(6);
  expect(heard).toEqual([5]);
  expect(moments).toHaveLength(1);
});

it('is bad news when it hurts your team', () => {
  const { start, bowl, moments } = watched('a');
  bowl(0);
  start();
  bowl(6);
  bowl('W');
  expect(moments.map(({ mood }) => mood).sort()).toEqual(['happy', 'sad']);
});
