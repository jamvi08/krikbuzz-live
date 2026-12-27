import { Tabs } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { session } from '@/account/account.ts';
import { feedCard } from '@/live/card.ts';
import { follow } from '@/live/match.ts';
import { followPicks } from '@/predict/mine.ts';
import { color } from '@/theme.ts';
import { TabBar } from '@/ui/TabBar.tsx';
import { TopBar } from '@/ui/TopBar.tsx';

/** Every screen sits between the bar and the five tabs. A screen loads when it is first opened, and rests when it is not. */
export default function Layout() {
  useEffect(follow, []);
  useEffect(feedCard, []);
  useEffect(followPicks, []);
  useEffect(() => void session.check(), []);
  return (
    <KeyboardProvider>
      <View style={styles.app}>
        <StatusBar style="dark" />
        <TopBar />
        <Tabs
          backBehavior="initialRoute"
          tabBar={(props) => <TabBar {...props} />}
          screenOptions={{ headerShown: false, lazy: true, freezeOnBlur: true, sceneStyle: styles.app }}
        >
          <Tabs.Screen name="index" options={{ title: 'Live' }} />
          <Tabs.Screen name="predict" options={{ title: 'Predict' }} />
          <Tabs.Screen name="chat" options={{ title: 'Chat' }} />
          <Tabs.Screen name="ask" options={{ title: 'Ask' }} />
          <Tabs.Screen name="account" options={{ title: 'Account' }} />
        </Tabs>
      </View>
    </KeyboardProvider>
  );
}

const styles = StyleSheet.create({ app: { flex: 1, backgroundColor: color.paper } });
