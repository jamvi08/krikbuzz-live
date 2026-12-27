import { useFocusEffect } from 'expo-router';
import { useEffect } from 'react';
import { AccessibilityInfo } from 'react-native';
import { match, useBoard } from '@/live/match.ts';
import { newsOf } from '@/live/read.ts';
import { useTeam } from '@/live/team.ts';
import { Feed } from '@/screens/live/Feed.tsx';
import { watch } from '@/screens/live/watch.ts';
import { TeamPicker } from '@/ui/TeamPicker.tsx';
import { Waiting } from '@/ui/Waiting.tsx';

export default function Live() {
  const info = useBoard((board) => (board.state ? board.match : null));
  const asked = useTeam(info) !== null;
  useEffect(announce, []);
  useFocusEffect(watch);
  if (!info) return <Waiting />;
  return (
    <>
      <Feed />
      {!asked && <TeamPicker first match={info} />}
    </>
  );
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
