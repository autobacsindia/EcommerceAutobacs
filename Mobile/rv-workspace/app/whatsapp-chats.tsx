/**
 * WhatsApp chats (RV web /team/whatsapp-chats): customers' WhatsApp chats to
 * read and reply to (src/chats/ChatInbox). Who: GTM and the admin (the server's
 * canSeeChats); the server scopes each list. The list checks every 30 s while in
 * front (RV web gets changes live) and again on coming back from a chat.
 */
import { useQueryClient } from '@tanstack/react-query';
import { ChatInbox } from '../src/chats/ChatInbox';
import { WA_KEY, WA_LISTS_KEY } from '../src/chats/keys';
import { Screen } from '../src/ui';
import { usePullRefresh } from '../src/ui/usePullRefresh';
import { useScreenFocused } from '../src/ui/useScreenFocused';

export default function WhatsAppChats() {
  const qc = useQueryClient();
  const focused = useScreenFocused(() => void qc.invalidateQueries({ queryKey: WA_LISTS_KEY }));
  const pull = usePullRefresh(() => qc.invalidateQueries({ queryKey: WA_KEY }));
  return <Screen {...pull}><ChatInbox focused={focused} /></Screen>;
}
