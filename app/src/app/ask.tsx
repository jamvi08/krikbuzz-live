import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { memo, useEffect, useRef } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useAccount } from '@/account/account.ts';
import { questions, useQuestions } from '@/ask/mine.ts';
import type { Question } from '@/ask/questions.ts';
import { useBoard } from '@/live/match.ts';
import { color, HAIR, RADIUS, space, TOUCH } from '@/theme.ts';
import { Composer } from '@/ui/Composer.tsx';
import { SignInFirst } from '@/ui/SignInFirst.tsx';
import { Talk } from '@/ui/Talk.tsx';
import { Text } from '@/ui/Text.tsx';
import { Waiting } from '@/ui/Waiting.tsx';

const submit = async (text: string) => void questions.ask(text);
const keyOf = ({ id }: Question) => String(id);
const draw = ({ item }: { item: Question }) => <Answer question={item} />;

export default function Ask() {
  const live = useBoard((board) => board.state !== null && !board.saved);
  const signedIn = useAccount().user !== null;
  if (!live) return <Waiting />;
  return (
    <Talk
      foot={
        signedIn ? (
          <Composer label="Your question" max={200} action="Ask" busyAction="Ask" empty="Write a question first." submit={submit} />
        ) : (
          <SignInFirst to="ask" style={styles.sign} />
        )
      }
    >
      <Answers signedIn={signedIn} />
    </Talk>
  );
}

function Answers({ signedIn }: { signedIn: boolean }) {
  const asked = useQuestions();
  const list = useRef<FlashListRef<Question>>(null);
  // Keep the last answer in view, just above the box.
  useEffect(() => {
    if (asked.length > 0) list.current?.scrollToEnd({ animated: true });
  }, [asked]);
  return (
    <FlashList ref={list} data={asked} keyExtractor={keyOf} renderItem={draw} keyboardShouldPersistTaps="handled" ListHeaderComponent={<Head signedIn={signedIn} />} />
  );
}

function Head({ signedIn }: { signedIn: boolean }) {
  const chasing = useBoard((board) => board.state!.innings.length > 1);
  const examples = ['Who is the top scorer?', chasing ? 'What is the required rate?' : 'What is the run rate?', 'How did the last wicket fall?'];
  return (
    <View style={styles.head}>
      <Text kind="h1">Ask the match</Text>
      <Text style={styles.quiet}>Answers come only from this match’s scorecard. The AI reads your question, and never makes up a number.</Text>
      {signedIn ? (
        <View style={styles.examples}>
          {examples.map((text) => (
            <Pill key={text} title={text} onPress={() => void questions.ask(text)} />
          ))}
        </View>
      ) : (
        <Text kind="note">For example: {examples.join(' ')}</Text>
      )}
    </View>
  );
}

const Answer = memo(function Answer({ question: { id, text, answer, refused, failed } }: { question: Question }) {
  return (
    <View style={styles.answer}>
      <Text kind="strong">{text}</Text>
      <Text style={(answer === null || refused || failed) && styles.quiet}>{answer ?? 'Looking at the scorecard'}</Text>
      {failed && <Pill title="Ask again" onPress={() => void questions.ask(text, id)} />}
    </View>
  );
});

function Pill({ title, onPress }: { title: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.pill, pressed && styles.pressed]}>
      <Text kind="label">{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sign: { alignSelf: 'stretch', margin: space.md },
  head: { gap: space.sm, padding: space.md },
  quiet: { color: color.muted },
  examples: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.xxs },
  answer: { gap: space.xxs, padding: space.md, borderTopWidth: HAIR, borderColor: color.rule },
  pill: { alignSelf: 'flex-start', justifyContent: 'center', minHeight: TOUCH, paddingHorizontal: space.md, borderWidth: HAIR, borderColor: color.muted, borderRadius: RADIUS },
  pressed: { backgroundColor: color.paper2 },
});
