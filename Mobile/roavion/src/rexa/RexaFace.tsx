/**
 * Rexa's face (round) and her full-body "dancer" for the welcome screen — the
 * website's RexaChat Face and RexaDancer, rebuilt with Reanimated.
 *
 * Dancer: she sways to her own beat and, in her Christmas look, spins a full
 * 360° every few seconds by flipping through four drawn views (front,
 * three-quarter, side, back). All four are mounted from the start, so a spin
 * never flashes an empty frame. Tap her to make her spin. Reduced motion: she
 * stands still, front on.
 */
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type ImageStyle, type StyleProp } from 'react-native';
import { Image } from 'expo-image';
import Animated, {
  Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { MOOD_LABEL, REXA_FULL, XMAS_SPIN, XMAS_VIEWS, moodImage } from './images';
import type { RexaLook, RexaMood } from './rules';

export const RexaFace = memo(function RexaFace({
  mood, size, look, style,
}: { mood: RexaMood; size: number; look: RexaLook; style?: StyleProp<ImageStyle> }) {
  return (
    <Image
      source={moodImage(mood, look)}
      accessibilityLabel={MOOD_LABEL[mood]}
      style={[{ width: size, height: size, borderRadius: size / 2 }, style]}
      contentFit="cover"
      transition={120}
    />
  );
});

const SPIN_FRAME_MS = 110;
const SPIN_EVERY_MS = 4800;

export function RexaDancer({ look, width, height }: { look: RexaLook; width: number; height: number }) {
  const reduce = useReducedMotion();
  const canSpin = look === 'christmas';
  const [frame, setFrame] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const sway = useSharedValue(0);

  const spin = useCallback(() => {
    if (!canSpin || timer.current || reduce) return;
    let i = 0;
    timer.current = setInterval(() => {
      i += 1;
      if (i >= XMAS_SPIN.length) {
        if (timer.current) clearInterval(timer.current);
        timer.current = null;
        setFrame(0);
        return;
      }
      setFrame(i);
    }, SPIN_FRAME_MS);
  }, [canSpin, reduce]);

  useEffect(() => {
    if (reduce) return undefined;
    sway.value = withRepeat(withSequence(
      withTiming(1, { duration: 800, easing: Easing.inOut(Easing.sin) }),
      withTiming(-1, { duration: 800, easing: Easing.inOut(Easing.sin) }),
    ), -1, true);
    if (!canSpin) return undefined;
    const first = setTimeout(spin, 900);
    const every = setInterval(spin, SPIN_EVERY_MS);
    return () => {
      clearTimeout(first);
      clearInterval(every);
      if (timer.current) clearInterval(timer.current);
      timer.current = null;
    };
  }, [canSpin, reduce, spin, sway]);

  const groove = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.abs(sway.value) * 4 }, { rotate: `${sway.value * 2.5}deg` }],
  }));
  const floor = useAnimatedStyle(() => ({ transform: [{ scaleX: 1 - Math.abs(sway.value) * 0.15 }] }));

  const current = XMAS_SPIN[frame];

  return (
    <Pressable
      onPress={spin}
      accessibilityRole="imagebutton"
      accessibilityLabel="Rexa, the Autobacs shopping assistant. Tap to make her spin"
      style={{ width, height }}
    >
      <Animated.View style={[s.floor, floor]} />
      {canSpin ? (
        <Animated.View style={[StyleSheet.absoluteFill, groove]}>
          {XMAS_VIEWS.map((v) => (
            <Image
              key={v.key}
              source={v.src}
              contentFit="contain"
              contentPosition="bottom"
              style={[
                StyleSheet.absoluteFill,
                { opacity: current.key === v.key ? 1 : 0 },
                current.key === v.key && current.flip ? { transform: [{ scaleX: -1 }] } : null,
              ]}
            />
          ))}
        </Animated.View>
      ) : (
        <Animated.View style={[s.card, groove]}>
          <Image source={REXA_FULL} contentFit="cover" style={StyleSheet.absoluteFill} />
        </Animated.View>
      )}
    </Pressable>
  );
}

/** A few slow snowflakes behind Santa Rexa. */
export function Snow({ width, height }: { width: number; height: number }) {
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { overflow: 'hidden' }]}>
      {[8, 26, 48, 70, 88].map((left, i) => <Flake key={left} left={(left / 100) * width} height={height} delay={i * 700} />)}
    </View>
  );
}

function Flake({ left, height, delay }: { left: number; height: number; delay: number }) {
  const reduce = useReducedMotion();
  const t = useSharedValue(0);
  useEffect(() => {
    if (reduce) return;
    const id = setTimeout(() => {
      t.value = withRepeat(withTiming(1, { duration: 3400, easing: Easing.linear }), -1, false);
    }, delay);
    return () => clearTimeout(id);
  }, [delay, reduce, t]);
  const style = useAnimatedStyle(() => ({
    opacity: t.value === 0 ? 0 : t.value < 0.15 ? t.value / 0.15 : 1 - (t.value - 0.15) / 0.85,
    transform: [{ translateY: t.value * height }, { translateX: Math.sin(t.value * 6.28) * 6 }],
  }));
  if (reduce) return null;
  return <Animated.Text style={[s.flake, { left }, style]}>❄</Animated.Text>;
}

const s = StyleSheet.create({
  floor: {
    position: 'absolute', bottom: -2, left: '15%', width: '70%', height: 10, borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.22)',
  },
  card: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: '#c9c9ce',
    borderWidth: 4,
    borderColor: '#ffffff',
    shadowColor: '#0f1111',
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 14 },
    elevation: 8,
  },
  flake: { position: 'absolute', top: 0, fontSize: 10, color: '#bae6fd' },
});
