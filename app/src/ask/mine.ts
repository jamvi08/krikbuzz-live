import { useSyncExternalStore } from 'react';
import { request, session } from '../account/account.ts';
import { MATCH } from '../config.ts';
import { Questions } from './questions.ts';

export const questions = new Questions((question) => request('POST', `/api/matches/${MATCH}/ask`, { question }));

const owner = () => questions.belongTo(session.getAccount().user?.id);
owner();
session.subscribe(owner);

export const useQuestions = () => useSyncExternalStore(questions.subscribe, questions.getList);
