import { plural } from '@web/scoring.ts';
import type { Player } from '@web/types.ts';
import { StyleSheet, View } from 'react-native';
import { useBoard } from '@/live/match.ts';
import { when } from '@/matches/words.ts';
import { color, font, HAIR, space, type } from '@/theme.ts';
import { Block } from '@/ui/Block.tsx';
import { Fold } from '@/ui/Fold.tsx';
import { Text } from '@/ui/Text.tsx';
import { Stands } from '../../../modules/stadium';
import { News } from './Score.tsx';

/** In place of the scoreboard, until the match starts. */
export function Soon() {
  const { title, venue, teams, starts } = useBoard(({ match, play }) => ({
    title: match?.title,
    venue: match ? `${match.venue}, ${plural(match.overs, 'over')} a side` : '',
    teams: match?.teams.map(({ short }) => short).join(' v '),
    starts: play?.startsAt ? `Starts ${when(play.startsAt)}` : 'Starts soon',
  }));
  return (
    <View style={styles.band}>
      <Stands ball={0} runs={0} style={StyleSheet.absoluteFill} />
      <News />
      <Text kind="h2" style={styles.paper}>
        {title}
      </Text>
      <Text kind="note" style={styles.pale}>
        {venue}
      </Text>
      <Text style={styles.teams} maxFontSizeMultiplier={1.3}>
        {teams}
      </Text>
      <Text kind="strong" style={styles.paper}>
        {starts}
      </Text>
      <Text kind="note" style={[styles.pale, styles.hint]}>
        It opens here by itself. You can already chat and predict the first over.
      </Text>
    </View>
  );
}

const ROLES: Record<Player['role'], string> = { bat: 'Batter', wk: 'Wicket-keeper', all: 'All-rounder', bowl: 'Bowler' };

export function LineUps() {
  const teams = useBoard((board) => board.match?.teams);
  return (
    <Block title="The teams">
      <View style={styles.teamsList}>
        {teams?.map(({ id, name, players }) => (
          <Fold key={id} title={name} aside={plural(players.length, 'player')}>
            {players.map((player, i) => (
              <View key={player.name} style={styles.player} accessible>
                <Text style={styles.number}>{i + 1}</Text>
                <Text style={styles.name}>{player.name}</Text>
                <Text kind="note">{ROLES[player.role]}</Text>
              </View>
            ))}
          </Fold>
        ))}
      </View>
    </Block>
  );
}

const styles = StyleSheet.create({
  band: { padding: space.md, paddingTop: space.lg, paddingBottom: space.lg + 40, backgroundColor: color.ink },
  paper: { color: color.paper },
  pale: { color: color.onInk2 },
  teams: { ...font.display, ...type.score, fontSize: 52, lineHeight: 56, marginTop: space.md, color: color.paper, letterSpacing: -1 },
  hint: { marginTop: space.xs },
  teamsList: { borderBottomWidth: HAIR, borderColor: color.rule },
  player: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm, paddingVertical: space.xs },
  number: { ...font.figure, ...type.sm, width: 22, textAlign: 'right', color: color.muted },
  name: { flex: 1 },
});
