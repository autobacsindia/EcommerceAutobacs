/** Search inside one chat; a result goes back to the chat, at that message. */
import { router, useLocalSearchParams } from 'expo-router';
import type { Message } from '../../src/api/types';
import { MessageSearch } from '../../src/chat/MessageSearch';
import { messageParams } from '../../src/lib/openView';

export default function SearchChat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const open = (m: Message) => router.dismissTo({ pathname: '/chat/[id]', params: messageParams(m, id) });
  return <MessageSearch channelId={id} onOpen={open} />;
}
