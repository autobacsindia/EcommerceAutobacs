/**
 * Reply to the customer on Instagram — RV web's rules. Every send is a REAL message:
 * one key per message (the server sends a key once), the key changes only after the
 * server answered, and nothing is shown as sent until the server confirms it.
 */
import { useRef, useState } from 'react';
import { TextInput, View } from 'react-native';
import { useMutation } from '@tanstack/react-query';
import { ApiError, errorMessage, gtmApi } from '../api';
import { formatWhen } from '../lib/dates';
import { newClientId } from '../lib/device';
import { DM_MAX, whyNoReply, type InstagramChat } from '../lib/instagram';
import { afterSendError } from '../lib/whatsapp';
import { colors, font, radius, spacing } from '../theme';
import { Button, Card, T } from '../ui';

export function InstagramReply({ chat, off, onChat }: { chat: InstagramChat; off: boolean; onChat: (c: InstagramChat | null) => void }) {
  const key = useRef(newClientId());
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const send = useMutation({
    mutationFn: () => gtmApi.sendDm(chat.id, text, key.current),
    meta: { haptic: true },
    onSuccess: (res) => {
      key.current = newClientId();
      setText('');
      setError('');
      onChat(res.chat);
    },
    onError: (e) => {
      const r = afterSendError(e instanceof ApiError ? e : null);
      if (r.newKey) key.current = newClientId();
      // It may have gone out: clear the box so one more press cannot send it twice.
      if (r.checking) setText('');
      setError(errorMessage(e));
      onChat(null);
    },
  });
  const closed = whyNoReply(chat, off);
  if (closed) return <Card><T kind="small">{closed}</T></Card>;
  return (
    <View style={{ gap: spacing.sm }}>
      <TextInput
        value={text}
        onChangeText={setText}
        editable={!send.isPending}
        placeholder="Write your reply…"
        placeholderTextColor={colors.muted}
        multiline
        maxLength={DM_MAX}
        accessibilityLabel="Your reply"
        style={{
          borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 10, minHeight: 48, maxHeight: 140,
          textAlignVertical: 'top', fontFamily: font.regular, fontSize: 15, color: colors.ink, backgroundColor: colors.card,
        }}
      />
      {chat.reply.windowClosesAt ? <T kind="caption">You can reply here until {formatWhen(chat.reply.windowClosesAt)}.</T> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
      <Button label="Send on Instagram" icon="send" variant="primary" loading={send.isPending} disabled={!text.trim() || send.isPending}
        onPress={() => { if (text.trim() && !send.isPending) send.mutate(); }} />
    </View>
  );
}
