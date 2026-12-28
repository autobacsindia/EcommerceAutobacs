/**
 * Home hero — a swipeable carousel of photo banners (owner's final mockup,
 * 2026-12-13): a lifestyle photo with the words on a green fade at the left,
 * plus the promo banner admins switched on (`/promo-banners/active`).
 *
 * Every size comes from the card's width (heroLayout.ts), so the banner keeps
 * its proportions on every phone and the words never touch the dots.
 *
 *   - `feature`: a photo that ships with the app, words on the left.
 *   - `banner`: the admin's artwork, always shown whole. When its shape differs
 *     from the card, a soft blurred copy fills the edges, so words painted into
 *     the artwork are never cropped.
 *
 * Auto-advances every few seconds while Home is focused and the customer isn't
 * touching it; off for reduced motion. Display only.
 */
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, useWindowDimensions, type FlatList, type ListRenderItemInfo } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  runOnUI,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { useFocusEffect, useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { alpha, colors, elevation, font, fs, fsBox, palette, radius, spacing } from '../theme';
import { PressScale, Shimmer, useReduceMotion } from '../ui';
import { HERO_DOTS_H, heroLayout, type HeroLayout } from './heroLayout';
import { Text } from '../ui/selectable';

export type HeroSlide =
  | { kind: 'banner'; key: string; image: string; title: string; cta: string; route: string }
  | { kind: 'feature'; key: string; image: number; title: string; accent?: string; subtitle: string; cta: string; route: string };

const AUTO_ADVANCE_MS = 6000;
const FEATURE_SHADE = '#06281a';

const FeatureSlide = memo(function FeatureSlide({ slide, l }: { slide: Extract<HeroSlide, { kind: 'feature' }>; l: HeroLayout }) {
  const router = useRouter();
  const { w, h } = l;
  return (
    <PressScale
      onPress={() => router.push(slide.route as never)}
      haptic="light"
      scaleTo={0.99}
      style={{ width: w, height: h, backgroundColor: FEATURE_SHADE }}
      accessibilityRole="button"
      accessibilityLabel={`${slide.title} ${slide.accent ?? ''}. ${slide.cta}`}
    >
      <Image source={slide.image} style={[s.featurePhoto, { width: w * 0.66, height: h }]} contentFit="cover" contentPosition="center" transition={200} />
      <LinearGradient
        pointerEvents="none"
        colors={[FEATURE_SHADE, FEATURE_SHADE, alpha(FEATURE_SHADE, 0.7), alpha(FEATURE_SHADE, 0)]}
        locations={[0, 0.35, 0.48, 0.68]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={[s.featureCopy, { left: l.pad, width: w * 0.56 }]} pointerEvents="none">
        <Text
          style={[s.featureTitle, { fontSize: fsBox(l.title), lineHeight: fsBox(l.titleLine) }]}
          numberOfLines={2}
          adjustsFontSizeToFit
          minimumFontScale={0.75}
        >
          {slide.title}
          {slide.accent ? <Text style={{ color: palette.lime }}>{` ${slide.accent}`}</Text> : null}
        </Text>
        <Text style={[s.featureSub, { marginTop: l.subGap, fontSize: fsBox(l.sub), lineHeight: fsBox(l.subLine) }]} numberOfLines={2}>
          {slide.subtitle}
        </Text>
        <View style={[s.featureCta, { marginTop: l.ctaGap, height: l.cta, paddingHorizontal: l.cta * 0.45 }]}>
          <Text style={[s.featureCtaText, { fontSize: fsBox(l.ctaText) }]} numberOfLines={1}>{slide.cta}</Text>
          <Ionicons name="arrow-forward" size={l.ctaText + 1} color={palette.greenDeep} />
        </View>
      </View>
    </PressScale>
  );
});

const BannerSlide = memo(function BannerSlide({ slide, l }: { slide: Extract<HeroSlide, { kind: 'banner' }>; l: HeroLayout }) {
  const router = useRouter();
  const source = { uri: slide.image };
  return (
    <PressScale
      onPress={() => router.push(slide.route as never)}
      haptic="light"
      scaleTo={0.99}
      style={{ width: l.w, height: l.h, backgroundColor: colors.card, overflow: 'hidden' }}
      accessibilityRole="button"
      accessibilityLabel={`${slide.title}. ${slide.cta}`}
    >
      <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={24} cachePolicy="memory-disk" />
      <Image source={source} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="memory-disk" transition={250} />
      <View style={s.bannerCta} pointerEvents="none">
        <Text style={s.bannerCtaText}>{slide.cta}</Text>
        <Ionicons name="arrow-forward" size={12} color={colors.ink} />
      </View>
    </PressScale>
  );
});

/** Round dots; the current one fills lime (owner's mockup). */
function Dot({ i, w, scrollX }: { i: number; w: number; scrollX: SharedValue<number> }) {
  const st = useAnimatedStyle(() => ({
    opacity: interpolate(scrollX.value, [(i - 1) * w, i * w, (i + 1) * w], [0, 1, 0], Extrapolation.CLAMP),
  }));
  return (
    <View style={s.dot}>
      <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: 5, backgroundColor: palette.lime }, st]} />
    </View>
  );
}

export function HeroSkeleton() {
  const { w, h } = heroLayout(useWindowDimensions().width);
  return <Shimmer width={w} height={h} radius={radius.xl} style={{ alignSelf: 'center' }} />;
}

export default function HeroCarousel({ slides }: { slides: HeroSlide[] }) {
  const reduce = useReduceMotion();
  const { width } = useWindowDimensions();
  const l = useMemo(() => heroLayout(width), [width]);
  const { w, h } = l;
  const list = useAnimatedRef<FlatList<HeroSlide>>();
  const scrollX = useSharedValue(0);
  const [index, setIndex] = useState(0);
  const touching = useRef(false);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollX.value = e.contentOffset.x;
    },
  });

  // No dependency list: on phones Reanimated tracks what the worklet reads (w
  // included) and warns that a list "should only be used on the web".
  useAnimatedReaction(
    () => Math.round(scrollX.value / w),
    (i, prev) => {
      if (i !== prev) runOnJS(setIndex)(i);
    },
  );

  // Auto-advance while Home is focused and the customer isn't touching it.
  useFocusEffect(
    useCallback(() => {
      if (reduce || slides.length < 2) return undefined;
      const id = setInterval(() => {
        if (touching.current) return;
        // Read the live offset rather than state, so the timer never fights a swipe.
        const next = (Math.round(scrollX.value / w) + 1) % slides.length;
        runOnUI((x: number) => {
          'worklet';
          scrollTo(list, x, 0, true);
        })(next * w);
      }, AUTO_ADVANCE_MS);
      return () => clearInterval(id);
    }, [reduce, slides.length, w, scrollX, list]),
  );

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<HeroSlide>) =>
      item.kind === 'feature' ? <FeatureSlide slide={item} l={l} /> : <BannerSlide slide={item} l={l} />,
    [l],
  );

  if (!slides.length) return null;

  return (
    <View style={[s.hero, { width: w, height: h }]}>
      <Animated.FlatList
        ref={list}
        horizontal
        pagingEnabled
        data={slides}
        keyExtractor={(sl) => sl.key}
        renderItem={renderItem}
        onScroll={onScroll}
        scrollEventThrottle={16}
        showsHorizontalScrollIndicator={false}
        getItemLayout={(_, i) => ({ length: w, offset: w * i, index: i })}
        onScrollBeginDrag={() => {
          touching.current = true;
        }}
        onScrollEndDrag={() => {
          touching.current = false;
        }}
        onMomentumScrollEnd={() => {
          touching.current = false;
        }}
        accessibilityLabel={`Offers, ${index + 1} of ${slides.length}`}
      />
      {slides.length > 1 && (
        <View style={s.dots} pointerEvents="none">
          {slides.map((sl, i) => (
            <Dot key={sl.key} i={i} w={w} scrollX={scrollX} />
          ))}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  hero: {
    alignSelf: 'center',
    borderRadius: radius.lg + 2,
    overflow: 'hidden',
    backgroundColor: FEATURE_SHADE,
    ...elevation.e2,
  },

  featurePhoto: { position: 'absolute', top: 0, right: 0 },
  featureCopy: { position: 'absolute', top: 0, bottom: HERO_DOTS_H, justifyContent: 'center' },
  featureTitle: {
    fontFamily: font.extrabold, fontStyle: 'italic', letterSpacing: -0.5, color: palette.white,
    textShadowColor: 'rgba(0,0,0,0.35)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6,
  },
  featureSub: { fontFamily: font.medium, color: alpha(palette.white, 0.92) },
  featureCta: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: radius.pill, backgroundColor: palette.lime },
  featureCtaText: { fontFamily: font.extrabold, color: palette.greenDeep },

  bannerCta: {
    position: 'absolute', left: spacing.md, bottom: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 5,
    height: 28, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: colors.card, ...elevation.e1,
  },
  bannerCtaText: { fontFamily: font.bold, fontSize: fs(12), color: colors.ink },

  dots: { position: 'absolute', bottom: 10, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: alpha(palette.white, 0.6), overflow: 'hidden' },
});
