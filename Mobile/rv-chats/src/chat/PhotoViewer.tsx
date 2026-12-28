/**
 * Photos full screen inside the app (WhatsApp's viewer): swipe between every
 * photo of the chat, pinch or double-tap to zoom, drag down to close, and
 * Forward / Save / Share underneath. One host, mounted in the root layout;
 * anywhere in the app calls openPhotos().
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Image, Modal, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  GestureDetector, GestureHandlerRootView, useExclusiveGestures, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture,
} from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { errorMessage, fileSource } from '../api';
import { clock, dayLabel } from '../lib/format';
import type { Photo } from '../lib/media';
import { colors, font, spacing } from '../theme';
import { successHaptic } from './haptics';
import { saveToGallery, shareChatFile } from './openFile';
import { Pressable, Text } from '../ui/selectable';

const MAX_ZOOM = 5;
const DOUBLE_TAP_ZOOM = 2.5;
const CLOSE_AFTER = 110;

let handler: ((photos: Photo[], index: number) => void) | null = null;
export function openPhotos(photos: Photo[], index = 0): void {
  if (photos.length) handler?.(photos, Math.max(0, Math.min(index, photos.length - 1)));
}

export function PhotoViewerHost() {
  const [open, setOpen] = useState<{ photos: Photo[]; index: number } | null>(null);
  useEffect(() => {
    handler = (photos, index) => setOpen({ photos, index });
    return () => {
      handler = null;
    };
  }, []);
  if (!open) return null;
  return <Viewer photos={open.photos} start={open.index} onClose={() => setOpen(null)} />;
}

function Viewer({ photos, start, onClose }: { photos: Photo[]; start: number; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const [index, setIndex] = useState(start);
  const [zoomed, setZoomed] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [busy, setBusy] = useState(false);
  const list = useRef<FlatList<Photo>>(null);
  const photo = photos[index];
  const toggleChrome = useCallback(() => setChrome((v) => !v), []);

  const run = (what: string, job: () => Promise<string | null | void>) => {
    if (busy) return;
    setBusy(true);
    job()
      .then((problem) => {
        if (problem) Alert.alert(`Not ${what}`, problem);
        else if (what === 'saved') {
          successHaptic();
          Alert.alert('Saved', 'Saved to your phone’s gallery.');
        }
      })
      .catch((e) => Alert.alert(`Not ${what}`, errorMessage(e)))
      .finally(() => setBusy(false));
  };

  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent supportedOrientations={['portrait', 'landscape']}>
      <GestureHandlerRootView style={styles.fill}>
        <FlatList
          ref={list}
          data={photos}
          horizontal
          pagingEnabled
          scrollEnabled={!zoomed}
          initialScrollIndex={start}
          getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
          keyExtractor={(p, i) => `${p.url}-${i}`}
          showsHorizontalScrollIndicator={false}
          initialNumToRender={1}
          windowSize={3}
          onMomentumScrollEnd={(e) => setIndex(Math.max(0, Math.min(photos.length - 1, Math.round(e.nativeEvent.contentOffset.x / width))))}
          renderItem={({ item }) => (
            <ZoomPhoto photo={item} width={width} height={height} onZoomed={setZoomed} onTap={toggleChrome} onClose={onClose} />
          )}
        />
        {chrome ? (
          <>
            <View style={[styles.top, { paddingTop: top + spacing.sm }]}>
              <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Close photo">
                <Ionicons name="arrow-back" size={26} color={colors.white} />
              </Pressable>
              <View style={{ flex: 1 }}>
                {photo?.by ? <Text style={styles.name} numberOfLines={1}>{photo.by}</Text> : null}
                {photo?.at ? <Text style={styles.when}>{dayLabel(photo.at)}, {clock(photo.at)}</Text> : null}
              </View>
              {photos.length > 1 ? <Text style={styles.when}>{index + 1} of {photos.length}</Text> : null}
            </View>
            <View style={[styles.bottom, { paddingBottom: bottom + spacing.md }]}>
              {photo?.messageId ? (
                <Tool
                  icon="arrow-redo-outline"
                  label="Forward"
                  onPress={() => {
                    onClose();
                    router.push({ pathname: '/forward', params: { msg: photo.messageId! } });
                  }}
                />
              ) : null}
              <Tool icon="download-outline" label="Save" disabled={busy} onPress={() => run('saved', () => saveToGallery(photo))} />
              <Tool icon="share-social-outline" label="Share" disabled={busy} onPress={() => run('shared', () => shareChatFile(photo))} />
            </View>
          </>
        ) : null}
      </GestureHandlerRootView>
    </Modal>
  );
}

function Tool({ icon, label, onPress, disabled }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.tool, disabled && { opacity: 0.4 }]} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={24} color={colors.white} />
      <Text style={styles.toolText}>{label}</Text>
    </Pressable>
  );
}

function ZoomPhoto({ photo, width, height, onZoomed, onTap, onClose }: {
  photo: Photo; width: number; height: number; onZoomed: (z: boolean) => void; onTap: () => void; onClose: () => void;
}) {
  const src = useQuery({ queryKey: ['file-src', photo.url], queryFn: () => fileSource(photo.url), staleTime: 10 * 60_000 });
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');
  const [zoomed, setZoomedHere] = useState(false);
  const scale = useSharedValue(1);
  const from = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const x0 = useSharedValue(0);
  const y0 = useSharedValue(0);
  const setZoom = (z: boolean) => {
    setZoomedHere(z);
    onZoomed(z);
  };

  const settle = (to: number) => {
    'worklet';
    const s = Math.max(1, Math.min(MAX_ZOOM, to));
    const flat = s < 1.05;
    // Never let the photo be dragged off the screen.
    const mx = flat ? 0 : (width * (s - 1)) / 2;
    const my = flat ? 0 : (height * (s - 1)) / 2;
    scale.value = withTiming(flat ? 1 : s, { duration: 160 });
    x.value = withTiming(Math.max(-mx, Math.min(mx, x.value)), { duration: 160 });
    y.value = withTiming(Math.max(-my, Math.min(my, y.value)), { duration: 160 });
    from.value = flat ? 1 : s;
    scheduleOnRN(setZoom, !flat);
  };

  const pinch = usePinchGesture({
    onUpdate: (e) => {
      'worklet';
      scale.value = Math.max(0.8, Math.min(MAX_ZOOM, from.value * e.scale));
    },
    onDeactivate: () => {
      'worklet';
      settle(scale.value);
    },
  });
  // Zoomed in: one finger moves the photo about.
  const move = usePanGesture({
    enabled: zoomed,
    onActivate: () => {
      'worklet';
      x0.value = x.value;
      y0.value = y.value;
    },
    onUpdate: (e) => {
      'worklet';
      x.value = x0.value + e.translationX;
      y.value = y0.value + e.translationY;
    },
    onDeactivate: () => {
      'worklet';
      settle(scale.value);
    },
  });
  // Not zoomed: drag up or down to close; sideways belongs to the list (next photo).
  const away = usePanGesture({
    enabled: !zoomed,
    maxPointers: 1,
    activeOffsetY: [-18, 18],
    failOffsetX: [-14, 14],
    onUpdate: (e) => {
      'worklet';
      y.value = e.translationY;
    },
    onDeactivate: (e) => {
      'worklet';
      if (Math.abs(e.translationY) > CLOSE_AFTER) scheduleOnRN(onClose);
      else y.value = withTiming(0, { duration: 160 });
    },
  });
  const twice = useTapGesture({
    numberOfTaps: 2,
    onDeactivate: () => {
      'worklet';
      settle(from.value > 1.05 ? 1 : DOUBLE_TAP_ZOOM);
    },
  });
  const once = useTapGesture({
    numberOfTaps: 1,
    onDeactivate: () => {
      'worklet';
      scheduleOnRN(onTap);
    },
  });
  const taps = useExclusiveGestures(twice, once);
  const gesture = useSimultaneousGestures(pinch, move, away, taps);
  const moving = useAnimatedStyle(() => ({
    opacity: scale.value > 1.01 ? 1 : 1 - Math.min(0.6, Math.abs(y.value) / 500),
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <View style={{ width, height, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel={`Photo ${photo.name}`}>
        <Animated.View style={[{ width, height }, moving]}>
          {src.data ? (
            <Image
              source={src.data}
              style={{ width, height }}
              resizeMode="contain"
              onLoad={() => setState('ok')}
              onError={() => setState('failed')}
              accessibilityIgnoresInvertColors
            />
          ) : null}
        </Animated.View>
        {state === 'ok' ? null : (
          <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]} pointerEvents="none">
            {state === 'failed' || src.isError ? (
              <Text style={styles.when}>This photo could not be loaded. Close it and try again.</Text>
            ) : (
              <ActivityIndicator color={colors.white} size="large" />
            )}
          </View>
        )}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.viewer },
  top: {
    position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: spacing.lg,
    paddingHorizontal: spacing.lg, paddingBottom: spacing.md, backgroundColor: colors.viewerBar,
  },
  bottom: {
    position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', justifyContent: 'space-around',
    paddingTop: spacing.md, backgroundColor: colors.viewerBar,
  },
  name: { fontFamily: font.bold, fontSize: 16, color: colors.white },
  when: { fontFamily: font.regular, fontSize: 13, color: colors.camText },
  tool: { alignItems: 'center', gap: 3, minWidth: 70 },
  toolText: { fontFamily: font.medium, fontSize: 12, color: colors.white },
});
