import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useAccount } from '@/account/account.ts';
import { useBoard } from '@/live/match.ts';
import { picks } from '@/predict/mine.ts';
import { nextOver } from '@/predict/picks.ts';
import { NextOver } from '@/screens/predict/NextOver.tsx';
import { Leaderboard, YourPicks } from '@/screens/predict/Tables.tsx';
import { color, space } from '@/theme.ts';
import { SignInFirst } from '@/ui/SignInFirst.tsx';
import { Text } from '@/ui/Text.tsx';
import { Waiting } from '@/ui/Waiting.tsx';

export default function Predict() {
  // Only the live match can be predicted, never the saved one.
  const live = useBoard((board) => board.state !== null && !board.saved);
  const more = useBoard(({ match, state, play }) => match !== null && state !== null && nextOver(match, state, play) !== null);
  const signedIn = useAccount().user !== null;
  useFocusEffect(
    useCallback(() => {
      picks.watch(true);
      return () => picks.watch(false);
    }, []),
  );
  if (!live) return <Waiting />;
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.top}>
        <Text kind="h1">Predict the next over</Text>
        <Text style={styles.lede}>Score 10 points for the right range and 3 for the one beside it.</Text>
        {!more ? (
          <Text kind="strong" style={styles.sign}>
            There is no over left to predict in this match.
          </Text>
        ) : signedIn ? (
          <NextOver />
        ) : (
          <SignInFirst to="predict" style={styles.sign} />
        )}
      </View>
      {signedIn && <YourPicks />}
      <Leaderboard />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingVertical: space.md, paddingBottom: space.xl * 2 },
  top: { paddingHorizontal: space.md },
  lede: { marginTop: space.sm, color: color.muted },
  sign: { marginTop: space.lg },
});
