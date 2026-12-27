import { router } from 'expo-router';
import type { StyleProp, ViewStyle } from 'react-native';
import { Button } from './Button.tsx';

/** `to` ends the sentence: "Sign in to chat". */
export function SignInFirst({ to, style }: { to: string; style?: StyleProp<ViewStyle> }) {
  return <Button primary title={`Sign in to ${to}`} onPress={() => router.navigate('/account')} style={style} />;
}
