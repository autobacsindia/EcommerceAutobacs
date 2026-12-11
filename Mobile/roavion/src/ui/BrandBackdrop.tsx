/**
 * The premium green "forest" band (owner's mockup, 2026-12-11): deep green at
 * the top, mountain ridges and a pine line low down, and a soft fade into the
 * page so whatever sits on its lower edge (the search bar) floats across it.
 *
 *   <View>
 *     <BrandBackdrop fadeTo={colors.screen} />
 *     …header content (white logo, white icons, title)…
 *   </View>
 *
 * Drawn with plain Views (no images, no SVG dependency): it costs nothing to
 * download, scales to any width, and is the same in light and dark.
 *
 * `useLightStatusBar()` gives a screen with this band white status-bar icons
 * while it is focused, and puts the app's default back when it loses focus.
 */
import { memo, useCallback } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { alpha, forest, isDark } from '../theme';

/** A triangle: a peak `h` tall on a base `w` wide. */
function Peak({ x, w, h, color, bottom }: { x: number; w: number; h: number; color: string; bottom: number }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: x - w / 2,
        bottom,
        width: 0,
        height: 0,
        borderLeftWidth: w / 2,
        borderRightWidth: w / 2,
        borderBottomWidth: h,
        borderLeftColor: 'transparent',
        borderRightColor: 'transparent',
        borderBottomColor: color,
      }}
    />
  );
}

// Ridge shapes as fractions of the width, so every phone gets the same skyline.
const FAR = [
  [0.08, 0.5, 0.2], [0.34, 0.62, 0.28], [0.62, 0.55, 0.24], [0.9, 0.6, 0.3],
] as const;
const NEAR = [
  [0.0, 0.46, 0.16], [0.22, 0.5, 0.21], [0.5, 0.44, 0.15], [0.76, 0.52, 0.22], [1.0, 0.4, 0.14],
] as const;
// A row of pines along the ridge foot, deterministic so it never jumps.
const PINES = Array.from({ length: 22 }, (_, i) => ({
  x: (i + 0.5) / 22 + ((i * 37) % 7) / 300,
  h: 0.05 + (((i * 53) % 5) / 100),
}));

export const BrandBackdrop = memo(function BrandBackdrop({
  fadeTo,
  /** Where the ridges stand, as a fraction of the band's height from the bottom. */
  ridgeAt = 0.3,
  scale = 1,
}: {
  /** Shrinks the ridges and pines for a short band (tab titles). */
  scale?: number;
  /** The page colour under the band; the last stretch fades into it. Omit for a hard edge. */
  fadeTo?: string;
  ridgeAt?: number;
}) {
  const { width } = useWindowDimensions();
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient colors={[forest.top, forest.mid, forest.low]} locations={[0, 0.55, 1]} style={StyleSheet.absoluteFill} />
      {/* Soft light behind the peaks, like low sun through mist. */}
      <View style={[s.glow, { width: width * 0.9, height: width * 0.9, borderRadius: width * 0.45, left: width * 0.35 }]} />
      <View style={[StyleSheet.absoluteFill, { top: undefined, height: `${Math.round(ridgeAt * 100 + 30)}%` }]}>
        {FAR.map(([x, h, w], i) => (
          <Peak key={`f${i}`} x={x * width} w={w * width * 2.2} h={h * width * 0.32 * scale} color={forest.ridgeFar} bottom={width * 0.06 * scale} />
        ))}
        {NEAR.map(([x, h, w], i) => (
          <Peak key={`n${i}`} x={x * width} w={w * width * 2.4} h={h * width * 0.22 * scale} color={forest.ridge} bottom={0} />
        ))}
        {PINES.map((p, i) => (
          <Peak key={`p${i}`} x={p.x * width} w={width * 0.035 * scale} h={p.h * width * scale} color={forest.pine} bottom={0} />
        ))}
      </View>
      {fadeTo ? (
        <LinearGradient colors={[alpha(fadeTo, 0), fadeTo]} style={s.fade} />
      ) : null}
    </View>
  );
});

/**
 * Keeps the clock and battery on green once the band has scrolled away. Put it
 * last in a screen whose band scrolls (its height is the status-bar inset).
 */
export function StatusScrim({ height }: { height: number }) {
  return <View pointerEvents="none" style={[s.scrim, { height }]} />;
}

/** White status-bar icons while this screen is focused (it has the green band at the top). */
export function useLightStatusBar() {
  useFocusEffect(
    useCallback(() => {
      setStatusBarStyle('light');
      return () => setStatusBarStyle(isDark ? 'light' : 'dark');
    }, []),
  );
}

const s = StyleSheet.create({
  glow: { position: 'absolute', top: '-55%', backgroundColor: forest.mist },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '26%' },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: forest.top },
});
