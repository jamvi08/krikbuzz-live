import { Tabs } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { session } from '@/account/account.ts';
import { feedCard } from '@/live/card.ts';
import { follow, useBoard } from '@/live/match.ts';
import { followMatches, useOff } from '@/matches/list.ts';
import { followFives } from '@/predict/mine.ts';
import { color } from '@/theme.ts';
import { Gone } from '@/ui/Gone.tsx';
import { TabBar } from '@/ui/TabBar.tsx';
import { TopBar } from '@/ui/TopBar.tsx';

// The saved score is there already, so the ball makes way quickly.
SplashScreen.setOptions({ fade: true, duration: 120 });

/** Every screen sits between the bar and the five tabs. A screen loads when it is first opened, and rests when it is not. */
export default function Layout() {
  useEffect(follow, []);
  useEffect(followMatches, []);
  useEffect(feedCard, []);
  useEffect(followFives, []);
  useEffect(() => void session.check(), []);
  const id = useBoard((board) => board.id);
  return (
    <KeyboardProvider>
      <View style={styles.app}>
        <StatusBar style="dark" />
        <TopBar />
        {/* Nothing of one match may end up in the next, so each gets screens of its own. */}
        <Tabs
          key={id}
          initialRouteName="index"
          backBehavior="initialRoute"
          tabBar={(props) => <TabBar {...props} />}
          screenLayout={({ route, children }) => (route.name === 'account' || route.name === 'matches' ? children : <IfOn>{children}</IfOn>)}
          screenOptions={{ headerShown: false, lazy: true, freezeOnBlur: true, sceneStyle: styles.app }}
        >
          <Tabs.Screen name="index" options={{ title: 'Live' }} />
          <Tabs.Screen name="predict" options={{ title: 'Predict' }} />
          <Tabs.Screen name="chat" options={{ title: 'Chat' }} />
          <Tabs.Screen name="ask" options={{ title: 'Ask' }} />
          <Tabs.Screen name="account" options={{ title: 'Account' }} />
          <Tabs.Screen name="matches" options={{ title: 'Matches' }} />
        </Tabs>
      </View>
    </KeyboardProvider>
  );
}

const IfOn = ({ children }: { children: ReactNode }) => (useOff() ? <Gone /> : children);

const styles = StyleSheet.create({ app: { flex: 1, backgroundColor: color.paper } });
