/**
 * The premium green band behind every page title: deep green with the dark 4x4
 * from the home banner coming out of the shade on the right (owner's Accessories
 * mockup, 2026-12-29). It replaced the drawn mountain ridges, whose hard-edged
 * glow and triangles looked rough on large phones.
 *
 *   <View>
 *     <BrandBackdrop />
 *     …header content (white logo, white icons, title)…
 *   </View>
 *
 * The photo ships with the app, so the band is never empty while
 * something loads. `photo={false}` leaves the plain green (Home, whose own banner
 * shows the same car just below).
 *
 * `useLightStatusBar()` gives a screen with this band white status-bar icons
 * while it is focused, and puts the app's default back when it loses focus.
 */
import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from 'expo-router';
import { setStatusBarStyle } from 'expo-status-bar';
import { alpha, forest, isDark } from '../theme';

const PHOTO = require('../../assets/header-4x4.webp');

export const BrandBackdrop = memo(function BrandBackdrop({
  fadeTo,
  photo = true,
}: {
  /** The page colour under the band; the last stretch fades into it. Omit for a hard edge. */
  fadeTo?: string;
  photo?: boolean;
}) {
  return (
    <View style={[StyleSheet.absoluteFill, s.clip]} pointerEvents="none">
      <LinearGradient
        colors={photo ? [forest.top, forest.top, forest.mid] : [forest.top, forest.mid, forest.low]}
        locations={[0, 0.5, 1]}
        style={StyleSheet.absoluteFill}
      />
      {photo ? (
        <>
          <Image source={PHOTO} style={s.photo} contentFit="cover" contentPosition="right" transition={0} accessible={false} />
          {/* The words sit on solid green; the car shows through on the right. */}
          <LinearGradient
            colors={[forest.top, alpha(forest.top, 0.9), alpha(forest.top, 0.22), alpha(forest.top, 0.04)]}
            locations={[0, 0.38, 0.72, 1]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
          {/* Shade behind the status bar and the round buttons. */}
          <LinearGradient colors={[alpha(forest.top, 0.55), alpha(forest.top, 0)]} style={s.top} />
        </>
      ) : null}
      {fadeTo ? <LinearGradient colors={[alpha(fadeTo, 0), fadeTo]} style={s.fade} /> : null}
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

/** How many focused screens want white icons: moving between two of them must not end dark. */
let lightScreens = 0;

/** White status-bar icons while this screen is focused (it has the green band at the top). */
export function useLightStatusBar() {
  useFocusEffect(
    useCallback(() => {
      lightScreens += 1;
      setStatusBarStyle('light');
      return () => {
        lightScreens -= 1;
        if (lightScreens === 0) setStatusBarStyle(isDark ? 'light' : 'dark');
      };
    }, []),
  );
}

const s = StyleSheet.create({
  clip: { overflow: 'hidden' },
  photo: { position: 'absolute', top: 0, right: 0, bottom: 0, width: '72%' },
  top: { position: 'absolute', left: 0, right: 0, top: 0, height: '45%' },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '26%' },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: forest.top },
});
