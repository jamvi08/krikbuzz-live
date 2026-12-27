import { useSyncExternalStore } from 'react';
import { request, session } from '../account/account.ts';
import { match } from '../live/match.ts';
import { Questions } from './questions.ts';

export const questions = new Questions((question) => request('POST', `/api/matches/${match.getBoard().id}/ask`, { question }));

const owner = () => questions.belongTo(`${session.getAccount().user?.id}, ${match.getBoard().id}`);
owner();
session.subscribe(owner);
match.subscribe(owner);

export const useQuestions = () => useSyncExternalStore(questions.subscribe, questions.getList);
