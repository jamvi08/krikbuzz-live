import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import type { User } from '@/account/session.ts';
import { BAR, color, HAIR, space } from '@/theme.ts';
import { Link } from '@/ui/Link.tsx';
import { Text } from '@/ui/Text.tsx';

const ROLES: Partial<Record<string, string>> = { owner: 'Team owner', moderator: 'Moderator', admin: 'Admin' };

export function Profile({ user }: { user: User }) {
  const confirms = user.role !== 'admin'; // an admin comes from the settings of the server, without an email to check
  return (
    <View style={styles.page}>
      <Text kind="h1">Your account</Text>
      <View style={styles.details}>
        <Detail label="Name" value={user.name} first />
        <Detail label="Email" value={user.email} note={confirms && user.confirmed ? 'Confirmed' : undefined} />
        <Detail label="Role" value={ROLES[user.role] ?? 'Fan'} />
      </View>
      {confirms && user.confirmed === false && <Link title="Confirm your email" onPress={() => router.push('/account/confirm')} />}
    </View>
  );
}

function Detail({ label, value, note, first = false }: { label: string; value: string; note?: string; first?: boolean }) {
  return (
    <View style={[styles.detail, !first && styles.ruled]} accessible>
      <Text style={styles.quiet}>{label}</Text>
      <View style={styles.value}>
        <Text kind="strong" style={styles.right}>
          {value}
        </Text>
        {note !== undefined && <Text kind="note">{note}</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.md },
  details: { marginTop: space.md, borderTopWidth: BAR, borderBottomWidth: BAR, borderColor: color.rule2 },
  detail: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md, paddingVertical: space.sm },
  ruled: { borderTopWidth: HAIR, borderColor: color.rule },
  quiet: { color: color.muted },
  value: { flexShrink: 1, alignItems: 'flex-end' },
  right: { textAlign: 'right' },
});
