import { currentInnings, oversText, runRate, situation, teamById } from '@web/scoring.ts';
import { StyleSheet, View } from 'react-native';
import { useBoard } from '@/live/match.ts';
import { isOld, type Board } from '@/live/store.ts';
import { color, font, HAIR, space, type } from '@/theme.ts';
import { Text } from '@/ui/Text.tsx';
import { Stands } from '../../../modules/stadium';
import { SoundButton } from './SoundButton.tsx';

/** "2:32 pm", with the date if that was not today. */
function when(ts: string): string {
  const at = new Date(ts);
  const time = { hour: 'numeric', minute: '2-digit' } as const;
  const today = at.toDateString() === new Date().toDateString();
  return at.toLocaleString([], today ? time : { day: 'numeric', month: 'short', ...time });
}

const inningsOf = ({ state }: Board) => (state ? currentInnings(state) : null);

/** The one dark band. Each line of it reads its own part of the scoreboard. */
export function Score() {
  return (
    <View style={styles.band}>
      <Behind />
      <SoundButton />
      <Old />
      <Title />
      <Line />
      <Situation />
      <Facts />
    </View>
  );
}

function Behind() {
  const { ball, runs } = useBoard(({ balls }) => ({ ball: balls[0]?.seq ?? 0, runs: balls[0]?.runs ?? 0 }));
  return <Stands ball={ball} runs={runs} style={StyleSheet.absoluteFill} />;
}

function Old() {
  const text = useBoard((board) => {
    const ball = board.balls[0];
    if (!ball || !isOld(board)) return '';
    return `${board.offline || board.failures > 0 ? 'No connection. ' : ''}Score from ${when(ball.ts)}`;
  });
  return (
    <View accessibilityLiveRegion="polite">
      {text !== '' && (
        <View style={styles.old}>
          <Text kind="label">{text}</Text>
        </View>
      )}
    </View>
  );
}

function Title() {
  const { title, venue } = useBoard((board) => ({
    title: board.match?.title,
    venue: `${board.match?.venue}, ${inningsOf(board)?.number === 1 ? 'first' : 'second'} innings`,
  }));
  return (
    <View>
      <Text kind="h2" style={styles.paper}>
        {title}
      </Text>
      <Text kind="note" style={styles.pale}>
        {venue}
      </Text>
    </View>
  );
}

function Line() {
  const { team, runs, wickets, overs } = useBoard((board) => {
    const inn = inningsOf(board)!;
    return { team: teamById(board.match!, inn.batting).short, runs: inn.runs, wickets: inn.wickets, overs: oversText(inn.balls) };
  });
  return (
    <View style={styles.line} accessible accessibilityLabel={`${team} ${runs} for ${wickets} after ${overs} overs`}>
      <Text style={styles.team}>{team}</Text>
      <Text style={styles.runs} maxFontSizeMultiplier={1.3}>
        {runs}/{wickets}
      </Text>
      <Text style={styles.overs}>
        {overs} <Text style={styles.word}>overs</Text>
      </Text>
    </View>
  );
}

function Situation() {
  const { now, last } = useBoard((board) => {
    const inn = inningsOf(board)!;
    // A new match starts seconds after the last one ends, so its result stays up for two overs.
    const showLast = board.lastResult?.loop === board.state!.loop - 1 && inn.number === 1 && inn.balls < 12;
    return { now: situation(board.match!, board.state!), last: showLast ? board.lastResult!.text : '' };
  });
  return (
    <View style={styles.need}>
      <Text kind="strong" style={styles.paper}>
        {now}
      </Text>
      {last !== '' && (
        <Text kind="note" style={styles.pale}>
          Last match: {last}
        </Text>
      )}
    </View>
  );
}

function facts({ match, state }: Board): Record<string, string | number> {
  const inn = currentInnings(state!);
  const left = match!.overs * 6 - inn.balls;
  const rate = runRate(inn.runs, inn.balls).toFixed(2);
  if (inn.target === null) return { 'Run rate': rate, 'Balls left': left, Extras: Object.values(inn.extras).reduce((sum, n) => sum + n, 0) };
  return state!.result
    ? { 'Run rate': rate, 'Balls left': left, Target: inn.target }
    : { 'Run rate': rate, Required: runRate(inn.target - inn.runs, left).toFixed(2), Target: inn.target };
}

function Facts() {
  const all = useBoard(facts);
  return (
    <View style={styles.facts}>
      {Object.entries(all).map(([label, value]) => (
        <View key={label} style={styles.fact} accessible>
          <Text kind="note" style={styles.pale}>
            {label}
          </Text>
          <Text style={styles.value}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  band: { padding: space.md, paddingTop: space.lg, paddingBottom: space.lg + 40, backgroundColor: color.ink },
  paper: { color: color.paper },
  pale: { color: color.onInk2 },
  old: { alignSelf: 'flex-start', marginBottom: space.md, paddingHorizontal: space.xs, paddingVertical: space.xxs, backgroundColor: color.accent },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: space.sm, marginTop: space.md },
  team: { ...font.display, ...type.xxl, color: color.onInk2 },
  runs: { ...font.display, ...type.score, color: color.paper, letterSpacing: -1, fontVariant: ['tabular-nums'] },
  overs: { ...font.figure, ...type.xl, color: color.paper },
  word: { ...font.strong, ...type.sm, color: color.onInk2 },
  need: { marginTop: space.xs },
  facts: { flexDirection: 'row', gap: space.md, marginTop: space.lg, paddingTop: space.md, borderTopWidth: HAIR, borderColor: color.rule2 },
  fact: { flex: 1 },
  value: { ...font.figure, ...type.xl, color: color.paper },
});
