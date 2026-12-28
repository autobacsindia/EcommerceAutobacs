/**
 * A task / job photo. Files are served by the API to signed-in staff only, so
 * the image request carries the app's Bearer header (never a public URL).
 * A just-taken local photo (file://, blob:) is shown as it is.
 */
import { useState } from 'react';
import { Image, View, type ImageStyle, type StyleProp } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { tasksApi } from '../api';
import { colors, radius } from '../theme';
import { T } from '../ui';
import { Pressable } from '../ui/selectable';

const isRemote = (url: string) => url.startsWith('/') || /^https?:/i.test(url);

export function AuthImage({ url, style, onPress, fit = 'cover', failedText }: { url: string; fit?: 'cover' | 'contain'; /** Said when it cannot be shown (a payment proof must never be a silent grey box). */ failedText?: string; style?: StyleProp<ImageStyle>; onPress?: () => void }) {
  const remote = isRemote(url);
  const q = useQuery({ queryKey: ['file-src', url], queryFn: () => tasksApi.fileSource(url), enabled: remote, staleTime: 5 * 60_000 });
  const [failed, setFailed] = useState(false);
  const src = remote ? q.data : { uri: url, headers: {} };
  const box: StyleProp<ImageStyle> = [{ width: 96, height: 96, borderRadius: radius.sm, backgroundColor: colors.line }, style];
  if (failedText && (failed || q.error)) return <T kind="small" style={{ color: colors.bad }}>{failedText}</T>;
  if (!src || failed || q.error) return <View style={box as never} />;
  const img = <Image source={src} style={box} resizeMode={fit} onError={() => setFailed(true)} accessibilityIgnoresInvertColors />;
  return onPress ? <Pressable onPress={onPress} accessibilityRole="imagebutton" accessibilityLabel="Open photo">{img}</Pressable> : img;
}
