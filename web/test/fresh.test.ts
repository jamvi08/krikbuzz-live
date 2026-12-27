import { beforeEach, expect, it, vi } from 'vitest';

/** An open page finds a new version, and loads it when that disturbs nobody. */

let hidden: boolean, typed: string;
const page = new Map<string, () => void>();
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  [hidden, typed] = [false, ''];
  vi.stubGlobal('document', {
    get hidden() { return hidden; },
    addEventListener: (name: string, listener: () => void) => page.set(name, listener),
    querySelectorAll: () => [{ value: typed }],
  });
});

async function open(controller: object | null = {}) {
  const { keepFresh } = await import('../src/fresh.ts');
  let takesOver = () => {};
  const [reload, update] = [vi.fn(), vi.fn(async () => {})];
  const workers = { controller, register: async () => ({ update }), addEventListener: (_: string, listener: () => void) => (takesOver = listener) };
  keepFresh(workers as unknown as ServiceWorkerContainer, reload);
  await vi.advanceTimersByTimeAsync(0);
  const look = (away: boolean) => { hidden = away; page.get('visibilitychange')!(); };
  return { reload, update, takesOver: () => takesOver(), look };
}

it('asks now and then, and when the fan comes back', async () => {
  const { update, look, reload } = await open();
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(update).toHaveBeenCalledTimes(2);
  look(true);
  expect(update).toHaveBeenCalledTimes(2);
  look(false);
  expect(update).toHaveBeenCalledTimes(3);
  expect(reload).not.toHaveBeenCalled();
});

it('waits until nobody is looking', async () => {
  const { reload, takesOver, look } = await open();
  takesOver();
  expect(reload).not.toHaveBeenCalled(); // they see the Update button
  look(true);
  expect(reload).toHaveBeenCalledOnce();
});

it('loads at once in the background, but never throws away what was typed', async () => {
  const away = await open();
  hidden = true;
  away.takesOver();
  expect(away.reload).toHaveBeenCalledOnce();

  vi.resetModules();
  const writing = await open();
  typed = 'What a mat';
  hidden = true;
  writing.takesOver();
  writing.look(false);
  expect(writing.reload).not.toHaveBeenCalled();
});

it('does not take the first visit for a new version', async () => {
  const { reload, takesOver, look } = await open(null);
  takesOver();
  look(true);
  expect(reload).not.toHaveBeenCalled();
  takesOver(); // but this one is
  expect(reload).toHaveBeenCalledOnce();
});
