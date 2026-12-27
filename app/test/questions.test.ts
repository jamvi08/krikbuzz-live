import { expect, it, vi } from 'vitest';
import { ApiError } from '@/account/session.ts';
import { Questions } from '@/ask/questions.ts';

it('shows the question at once and the answer when it comes', async () => {
  const questions = new Questions(async () => ({ answer: '7.50 runs an over.', refused: false }));
  const asked = questions.ask('  What is the run rate? ');
  expect(questions.getList()).toMatchObject([{ text: 'What is the run rate?', answer: null }]);
  await asked;
  expect(questions.getList()).toMatchObject([{ answer: '7.50 runs an over.', failed: false }]);
});

it('says what went wrong, and replaces the question when it is asked again', async () => {
  const send = vi.fn().mockRejectedValueOnce(new ApiError(429, 'Too many questions.')).mockResolvedValue({ answer: 'Yes.', refused: false });
  const questions = new Questions(send);
  await questions.ask('Again?');
  const [failed] = questions.getList();
  expect(failed).toMatchObject({ answer: 'Too many questions.', failed: true });
  await questions.ask(failed!.text, failed!.id);
  expect(questions.getList()).toMatchObject([{ answer: 'Yes.', failed: false }]);
});

it('drops an answer that was meant for somebody who has signed out', async () => {
  const questions = new Questions(async () => ({ answer: 'Secret.', refused: false }));
  questions.belongTo('1');
  const asked = questions.ask('Mine?');
  questions.belongTo('2');
  await asked;
  expect(questions.getList()).toEqual([]);
});
