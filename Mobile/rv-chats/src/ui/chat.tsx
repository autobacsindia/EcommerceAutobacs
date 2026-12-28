/**
 * Chat building blocks: avatar, unread badge, a signed-in image.
 */
import { useState, useRef, type ReactElement } from 'react';
import { Image, View, type ImageStyle, type StyleProp } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { fileSource } from '../api';
import { avatarColor, initials, unreadLabel } from '../lib/format';
import type { Tick } from '../lib/timeline';
import { lookFor, type ChatLook } from '../lib/chatLook';
import { colors, font, radius, scheme } from '../theme';
import { Pressable, Text } from './selectable';

export function Avatar({
  name,
  url,
  size = 46,
  icon,
}: {
  name: string;
  url?: string | null;
  size?: number;
  /** A group/space icon: a plain name (green), or its own icon and colours (src/lib/chatLook). */
  icon?: 'people' | 'megaphone' | 'chatbubbles' | ChatLook | null;
}) {
  const [failed, setFailed] = useState(false);
  const look: ChatLook | null = !icon ? null : typeof icon === 'string' ? { icon, bg: colors.greenSoft, fg: colors.greenText } : lookFor(icon, scheme);
  const bg = look ? look.bg : avatarColor(name);
  const box = { width: size, height: size, borderRadius: size / 2 };
  // A group's photo is a chat file: it is read with the sign-in header.
  if (url?.startsWith('/')) return <GroupPhoto url={url} size={size} fallback={<Avatar name={name} size={size} icon={icon} />} />;
  if (url && !failed && /^https:\/\//.test(url)) {
    return <Image source={{ uri: url }} style={box} onError={() => setFailed(true)} accessibilityIgnoresInvertColors />;
  }
  return (
    <View style={[box, { backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }]} accessibilityElementsHidden>
      {look ? (
        <Ionicons name={look.icon} size={size * 0.46} color={look.fg} />
      ) : (
        <Text style={{ color: colors.white, fontFamily: font.bold, fontSize: size * 0.38 }}>{initials(name)}</Text>
      )}
    </View>
  );
}

function GroupPhoto({ url, size, fallback }: { url: string; size: number; fallback: ReactElement }) {
  const q = useQuery({ queryKey: ['file-src', url], queryFn: () => fileSource(url), staleTime: 10 * 60_000 });
  const [failed, setFailed] = useState(false);
  if (!q.data || failed) return fallback;
  return <Image source={q.data} style={{ width: size, height: size, borderRadius: size / 2 }} onError={() => setFailed(true)} accessibilityIgnoresInvertColors />;
}

export function Badge({ count, muted }: { count: number; muted?: boolean }) {
  if (count <= 0) return null;
  return (
    <View
      style={{
        minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center',
        backgroundColor: muted ? colors.mutedBadge : colors.green,
      }}
      accessibilityLabel={`${count} unread`}
    >
      <Text style={{ color: colors.white, fontFamily: font.bold, fontSize: 12 }}>{unreadLabel(count)}</Text>
    </View>
  );
}

/** A chat photo: the API serves it only to people in the chat, so the request carries the Bearer header. */
export function ChatImage({ url, style, onPress }: { url: string; style?: StyleProp<ImageStyle>; onPress?: () => void }) {
  const q = useQuery({ queryKey: ['file-src', url], queryFn: () => fileSource(url), staleTime: 10 * 60_000 });
  const [failed, setFailed] = useState(false);
  const retried = useRef(false);
  const box: StyleProp<ImageStyle> = [{ width: 220, height: 220, borderRadius: radius.md, backgroundColor: colors.line }, style];
  if (!q.data || failed) {
    // Offline or refused: a broken-image icon you can tap to try again (not an hourglass forever).
    const broken = failed || q.isError;
    return (
      <Pressable
        disabled={!broken}
        onPress={() => {
          setFailed(false);
          void q.refetch();
        }}
        accessibilityRole={broken ? 'button' : undefined}
        accessibilityLabel={broken ? 'Photo did not load. Tap to try again' : 'Loading photo'}
        style={[box as object, { alignItems: 'center', justifyContent: 'center' }]}
      >
        <Ionicons name={broken ? 'refresh' : 'hourglass-outline'} size={26} color={colors.muted} />
      </Pressable>
    );
  }
  const img = (
    <Image
      source={q.data}
      style={box}
      resizeMode="cover"
      onError={() => {
        // Usually a sign-in token that ran out while the photo's address was remembered: ask once more with a fresh one.
        if (retried.current) setFailed(true);
        else {
          retried.current = true;
          void q.refetch();
        }
      }}
      accessibilityIgnoresInvertColors
    />
  );
  return onPress ? (
    <Pressable onPress={onPress} accessibilityRole="imagebutton" accessibilityLabel="Open photo">
      {img}
    </Pressable>
  ) : (
    img
  );
}

/**
 * The tick on my own message: a clock while sending, ✓ sent, blue ✓✓ when
 * everyone else in the chat has read it (spaces never show ✓✓).
 */
export function ReadTick({ tick, size = 14 }: { tick: Tick; size?: number }) {
  if (tick === 'pending') return <Ionicons name="time-outline" size={size - 2} color={colors.muted} accessibilityLabel="Sending" />;
  return tick === 'seen' ? (
    <Ionicons name="checkmark-done" size={size} color={colors.read} accessibilityLabel="Read" />
  ) : (
    <Ionicons name="checkmark" size={size} color={colors.muted} accessibilityLabel="Sent" />
  );
}
