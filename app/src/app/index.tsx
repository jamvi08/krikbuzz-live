import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';
import { match, useBoard } from '@/live/match.ts';
import { newsOf } from '@/live/read.ts';
import { Feed } from '@/screens/live/Feed.tsx';
import { Waiting } from '@/ui/Waiting.tsx';

export default function Live() {
  const ready = useBoard((board) => board.state !== null);
  useEffect(announce, []);
  return ready ? <Feed /> : <Waiting />;
}

/** Tells a screen reader the big news and the score after every over. */
function announce() {
  let last = match.getBoard().state?.seq;
  return match.subscribe(() => {
    const { linked, balls, state } = match.getBoard();
    if (!linked || !state || state.seq === last) return;
    last = state.seq;
    const news = balls[0] && newsOf(balls[0]);
    if (news) AccessibilityInfo.announceForAccessibility(news);
  });
}
