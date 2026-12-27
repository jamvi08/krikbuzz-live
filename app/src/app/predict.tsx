import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useBoard } from '@/live/match.ts';
import { fives } from '@/predict/mine.ts';
import { MyFive } from '@/screens/predict/MyFive.tsx';
import { Waiting } from '@/ui/Waiting.tsx';

export default function Predict() {
  // Only the live match can be played, never the saved one.
  const live = useBoard((board) => board.state !== null && !board.saved);
  useFocusEffect(
    useCallback(() => {
      fives.watch(true);
      return () => fives.watch(false);
    }, []),
  );
  return live ? <MyFive /> : <Waiting />;
}
