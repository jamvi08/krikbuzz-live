import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { plural } from '@web/scoring.ts';
import type { ChatMessage } from '@web/types.ts';
import { memo, useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { request, useAccount } from '@/account/account.ts';
import { match, useBoard } from '@/live/match.ts';
import { color, font, HAIR, space, type } from '@/theme.ts';
import { Button } from '@/ui/Button.tsx';
import { Composer } from '@/ui/Composer.tsx';
import { SignInFirst } from '@/ui/SignInFirst.tsx';
import { Talk } from '@/ui/Talk.tsx';
import { Text } from '@/ui/Text.tsx';
import { Waiting } from '@/ui/Waiting.tsx';

const send = async (text: string) => {
  const { id } = match.getBoard();
  const { message } = await request<{ message: ChatMessage }>('POST', `/api/matches/${id}/chat`, { text });
  if (id === match.getBoard().id) match.hear(message);
};

export default function Chat() {
  const chat = useBoard((board) => board.chat);
  const { user } = useAccount();
  if (!chat) return <Waiting what="the chat" />;
  return (
    <Talk
      foot={
        user ? (
          <Composer label="Message" max={280} action="Send" busyAction="Sending" empty="Write a message first." submit={send} />
        ) : (
          <SignInFirst to="chat" style={styles.sign} />
        )
      }
    >
      <Messages chat={chat} userId={user?.id} />
    </Talk>
  );
}

/** So close to the end counts as being there. */
const NEAR = 80;
const keyOf = ({ id }: ChatMessage) => String(id);

function Messages({ chat, userId }: { chat: ChatMessage[]; userId?: string }) {
  const list = useRef<FlashListRef<ChatMessage>>(null);
  // Follow the conversation, unless the fan has scrolled up to read.
  const following = useRef(true);
  const [seen, setSeen] = useState(chat.at(-1)?.id ?? 0);
  const last = chat.at(-1);
  const own = last?.userId === userId;

  useEffect(() => {
    if (!last || !(following.current || own)) return;
    following.current = true;
    setSeen(last.id);
    list.current?.scrollToEnd({ animated: true });
  }, [last, own]);

  const scrolled = ({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const atEnd = contentOffset.y + layoutMeasurement.height >= contentSize.height - NEAR;
    following.current = atEnd;
    if (atEnd && last) setSeen(last.id);
  };
  const unread = chat.filter(({ id }) => id > seen).length;

  return (
    <View style={styles.fill}>
      <FlashList
        ref={list}
        data={chat}
        keyExtractor={keyOf}
        renderItem={({ item }) => <Message message={item} you={item.userId === userId} />}
        extraData={userId}
        onScroll={scrolled}
        keyboardShouldPersistTaps="handled"
        maintainVisibleContentPosition={{ startRenderingFromBottom: true }}
        ListHeaderComponent={
          <View style={styles.head}>
            <Text kind="h1">Fan chat</Text>
            {chat.length === 0 && <Text kind="note">No messages yet. Be the first to say something about this match.</Text>}
          </View>
        }
      />
      {unread > 0 && <Button title={plural(unread, 'new message')} onPress={() => list.current?.scrollToEnd({ animated: true })} style={styles.unread} />}
    </View>
  );
}

const Message = memo(function Message({ message, you }: { message: ChatMessage; you: boolean }) {
  return (
    <View style={[styles.message, you && styles.you]} accessible>
      <Text kind="label">
        {you ? 'You' : message.name} <Text style={styles.time}>{new Date(message.ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</Text>
      </Text>
      <Text>{message.text}</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  fill: { flex: 1 },
  sign: { alignSelf: 'stretch', margin: space.md },
  head: { gap: space.xs, padding: space.md, paddingBottom: space.sm },
  message: { paddingHorizontal: space.md, paddingVertical: space.sm, borderTopWidth: HAIR, borderColor: color.rule },
  you: { backgroundColor: color.paper2 },
  time: { ...font.figure, ...type.sm, color: color.muted },
  unread: { position: 'absolute', bottom: space.md, alignSelf: 'center', backgroundColor: color.paper },
});
