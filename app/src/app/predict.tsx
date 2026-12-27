import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useBoard } from '@/live/match.ts';
import { fives, game, picks } from '@/predict/mine.ts';
import { MyFive } from '@/screens/predict/MyFive.tsx';
import { NextOver } from '@/screens/predict/NextOver.tsx';
import { Waiting } from '@/ui/Waiting.tsx';

export default function Predict() {
  // Only the live match can be played, never the saved one.
  const live = useBoard((board) => board.state !== null && !board.saved);
  const open = game.useValue();
  useFocusEffect(
    useCallback(() => {
      const watched = open === 'five' ? fives : picks;
      watched.watch(true);
      return () => watched.watch(false);
    }, [open]),
  );
  if (!live) return <Waiting />;
  return open === 'five' ? <MyFive /> : <NextOver />;
}
