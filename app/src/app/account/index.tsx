import { StyleSheet, View } from 'react-native';
import { session, useAccount } from '@/account/account.ts';
import { Profile } from '@/screens/account/Profile.tsx';
import { signInLede, SignInForm } from '@/screens/account/SignInForm.tsx';
import { Settings } from '@/screens/account/Settings.tsx';
import { color, space } from '@/theme.ts';
import { Button } from '@/ui/Button.tsx';
import { Page } from '@/ui/Page.tsx';
import { Text } from '@/ui/Text.tsx';

export default function Account() {
  const { user, expired } = useAccount();
  return (
    // Whoever comes or goes starts at the top.
    <Page key={user?.id ?? ''}>
      {user ? (
        <Profile user={user} />
      ) : (
        <View style={styles.form}>
          <Text kind="h1">Sign in</Text>
          <Text style={styles.lede}>{signInLede(expired)}</Text>
          <SignInForm />
        </View>
      )}
      <Settings />
      {user && <Button title="Sign out" onPress={session.signOut} style={styles.leave} />}
    </Page>
  );
}

const styles = StyleSheet.create({
  form: { gap: space.md, paddingHorizontal: space.md },
  lede: { marginTop: -space.xxs, color: color.muted },
  leave: { marginTop: space.lg, marginLeft: space.md },
});
