/**
 * Rexa's face (round) and her full body for the welcome screen, the same as
 * the website's RexaChat Face and RexaVideo. Christmas: the 3D waving clip on
 * a loop. Regular: her photo card, swaying gently. Reduced motion: both still.
 */
import { memo, useEffect } from 'react';
import { StyleSheet, View, type ImageStyle, type StyleProp } from 'react-native';
import { Image } from 'expo-image';
import Animated, {
  Easing, FadeInDown, cancelAnimation, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withSequence, withTiming,
} from 'react-native-reanimated';
import { MOOD_LABEL, REXA_FULL, XMAS_WAVE, XMAS_WAVE_STILL, moodImage } from './images';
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

export function RexaBody({ look, width, height }: { look: RexaLook; width: number; height: number }) {
  const reduce = useReducedMotion();
  const sway = useSharedValue(0);
  const wave = look === 'christmas';

  useEffect(() => {
    if (reduce || wave) return undefined;
    sway.value = withRepeat(withSequence(
      withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.sin) }),
      withTiming(-1, { duration: 1200, easing: Easing.inOut(Easing.sin) }),
    ), -1, true);
    return () => cancelAnimation(sway);
  }, [reduce, wave, sway]);

  const groove = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.abs(sway.value) * 4 }, { rotate: `${sway.value * 2}deg` }],
  }));

  if (wave) {
    return (
      <Animated.View entering={reduce ? undefined : FadeInDown.duration(500)} style={{ width, height }}>
        <View style={s.floor} />
        <Image
          source={reduce ? XMAS_WAVE_STILL : XMAS_WAVE}
          accessibilityLabel="Rexa, the Autobacs shopping assistant, waving hello"
          autoplay
          contentFit="contain"
          contentPosition="bottom"
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    );
  }
  return (
    <Animated.View style={[s.card, { width, height }, groove]}>
      <Image source={REXA_FULL} accessibilityLabel="Rexa, the Autobacs shopping assistant" contentFit="cover" style={StyleSheet.absoluteFill} />
    </Animated.View>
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
    position: 'absolute', bottom: -3, left: '18%', width: '64%', height: 7, borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.12)',
  },
  card: {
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
