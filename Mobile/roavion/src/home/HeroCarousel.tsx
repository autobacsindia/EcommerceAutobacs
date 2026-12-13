/**
 * Home hero — a swipeable carousel of the website's own home banners.
 *
 * The website (Front-end/web `components/home/store/HeroBanners.tsx` +
 * `StoreHome.buildSlides`) composes its hero from live catalogue content:
 * Today's Deals (green), Shop by vehicle (mint), New arrivals — copy on the
 * left, real product photos on white plates. The app shows the same slides,
 * plus the promo banner admins switched on (`/promo-banners/active`) first.
 * When none of those exist the Home screen builds slides from the category
 * photos instead, so the hero is never a dark empty box.
 *
 * Slide kinds:
 *   - `banner`: the admin's artwork, full-bleed, light (no dark scrim over it).
 *   - `tone`: website slide, in the premium look (owner's mockup, 2026-12-11):
 *     a deep green panel, eyebrow, title with any "N% off" in lime, subtitle,
 *     lime button, and the first product photo large on the right.
 *   - `photo`: a category photo with a soft bottom fade and its name.
 *
 * Auto-advances every few seconds while Home is focused and the customer isn't
 * touching it; off for reduced motion. Display only — any "% off" is the
 * figure the server sent.
 */
import { memo, useCallback, useRef, useState } from 'react';
import { StyleSheet, Text, View, useWindowDimensions, type FlatList, type ListRenderItemInfo } from 'react-native';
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
import { SizedImage } from '../media/SizedImage';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { alpha, colors, elevation, font, palette, radius, slideTones, spacing, type, type SlideTone, fs } from '../theme';
import { PressScale, Shimmer, useReduceMotion } from '../ui';
import { splitAccent } from './rules';

export interface HeroPhoto {
  uri: string;
  /** Route the photo opens (its product). */
  route: string;
  name: string;
}

export type HeroSlide =
  | { kind: 'banner'; key: string; image: string; title: string; cta: string; route: string }
  | {
      kind: 'tone';
      key: string;
      tone: SlideTone;
      eyebrow: string;
      title: string;
      subtitle?: string;
      cta: string;
      route: string;
      photos: HeroPhoto[];
    }
  | { kind: 'photo'; key: string; image: string; eyebrow: string; title: string; cta: string; route: string }
  /** Owner's final mockup (2026-12-13): a full-bleed lifestyle photo, words on a green fade at the left. */
  | { kind: 'feature'; key: string; image: number; title: string; accent?: string; subtitle: string; cta: string; route: string };

const AUTO_ADVANCE_MS = 6000;
const FEATURE_SHADE = '#06281a';
const GUTTER = spacing.lg;
/** Enough height on a narrow phone for the words, the button and a row of photos. */
const MIN_HERO_H = 250;
/** Photo banners (the mockup's "Upgrade Your Drive") are wide and short. */
const MIN_FEATURE_H = 176;

/** Hero size from the window: wide card, capped so small phones still see the next row. */
export function useHeroSize(feature = false) {
  const { width, height } = useWindowDimensions();
  const w = width - GUTTER * 2;
  const h = feature
    ? Math.round(Math.min(Math.max(w * 0.56, MIN_FEATURE_H), height * 0.3, 240))
    : Math.round(Math.min(Math.max(w * 0.74, MIN_HERO_H), height * 0.4, 300));
  return { w, h };
}

function CtaPill({ label, onDark, onPress, lime }: { label: string; onDark?: boolean; onPress: () => void; lime?: boolean }) {
  const fg = lime ? palette.greenDeep : onDark ? palette.green : colors.white;
  return (
    <PressScale
      onPress={onPress}
      haptic="light"
      scaleTo={0.96}
      style={[s.cta, lime ? s.ctaLime : onDark ? s.ctaOnDark : s.ctaOnLight]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text style={[s.ctaText, { color: fg }]} numberOfLines={1}>{label}</Text>
      <Ionicons name="arrow-forward" size={15} color={fg} />
    </PressScale>
  );
}

const ToneSlide = memo(function ToneSlide({ slide, w, h }: { slide: Extract<HeroSlide, { kind: 'tone' }>; w: number; h: number }) {
  const router = useRouter();
  const t = slideTones[slide.tone];
  const [before, accent, after] = splitAccent(slide.title);
  const hero = slide.photos[0];
  // Premium card (owner's mockup, 2026-12-11; phone feedback 2026-12-12): deep
  // green, the product on a rounded-square white plate in the top-right corner,
  // the eyebrow and title beside it, and the subtitle and lime button running
  // the full width below. Catalogue photos are square, so a rounded square
  // shows the whole photo; a circle either cut it off (it also hung off the
  // card's edge) or left a grey square floating inside the ring.
  const d = Math.round(Math.min(w * 0.3, h * 0.42, 128));
  const narrow = w < 340;
  return (
    <View style={{ width: w, height: h }}>
      <LinearGradient colors={[t.from, t.to]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={[s.glow, { backgroundColor: alpha(colors.white, 0.06), width: w * 0.8, height: w * 0.8, borderRadius: w * 0.4 }]} pointerEvents="none" />
      {hero && (
        <PressScale
          onPress={() => router.push(hero.route as never)}
          haptic="selection"
          scaleTo={0.97}
          style={[s.spot, { width: d, height: d, borderRadius: d * 0.24 }]}
          accessibilityLabel={hero.name}
        >
          <View style={[s.spotHalo, { borderRadius: d * 0.24 + 8 }]} pointerEvents="none" />
          <View style={[s.spotPlate, { borderRadius: d * 0.24 }]}>
            <SizedImage uri={hero.uri} size={220} style={s.spotImg} contentFit="contain" cachePolicy="memory-disk" transition={250} />
          </View>
        </PressScale>
      )}
      <View style={s.copy} pointerEvents="box-none">
        <View style={{ minHeight: hero ? d : 0, paddingRight: hero ? d + spacing.md : 0, justifyContent: 'center' }}>
          <Text style={[s.eyebrow, { color: alpha(palette.white, 0.92) }]} numberOfLines={1}>{slide.eyebrow}</Text>
          <Text
            style={[s.title, { color: t.ink }, narrow && s.titleNarrow]}
            numberOfLines={3}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {before}
            {accent ? <Text style={{ color: palette.lime }}>{accent}</Text> : null}
            {after}
          </Text>
        </View>
        {!!slide.subtitle && <Text style={[s.sub, { color: t.muted }]} numberOfLines={2}>{slide.subtitle}</Text>}
        <View style={{ flex: 1 }} />
        <View style={{ marginTop: spacing.md, alignSelf: 'flex-start', minWidth: Math.min(w * 0.6, 240) }}>
          <CtaPill label={slide.cta} lime onPress={() => router.push(slide.route as never)} />
        </View>
      </View>
    </View>
  );
});

const FeatureSlide = memo(function FeatureSlide({ slide, w, h }: { slide: Extract<HeroSlide, { kind: 'feature' }>; w: number; h: number }) {
  const router = useRouter();
  const narrow = w < 340;
  return (
    <PressScale
      onPress={() => router.push(slide.route as never)}
      haptic="light"
      scaleTo={0.99}
      style={{ width: w, height: h, backgroundColor: palette.greenDeep }}
      accessibilityRole="button"
      accessibilityLabel={`${slide.title} ${slide.accent ?? ''}. ${slide.cta}`}
    >
      <Image source={slide.image} style={[StyleSheet.absoluteFill, { left: w * 0.28 }]} contentFit="cover" contentPosition="right" transition={200} />
      <LinearGradient
        pointerEvents="none"
        colors={[FEATURE_SHADE, FEATURE_SHADE, alpha(FEATURE_SHADE, 0.72), alpha(FEATURE_SHADE, 0)]}
        locations={[0, 0.22, 0.44, 0.66]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={[s.featureCopy, { maxWidth: w * 0.6 }]} pointerEvents="box-none">
        <Text style={[s.featureTitle, narrow && s.featureTitleNarrow]} numberOfLines={2}>
          {slide.title}
          {slide.accent ? <Text style={{ color: palette.lime }}>{` ${slide.accent}`}</Text> : null}
        </Text>
        <Text style={s.featureSub} numberOfLines={2}>{slide.subtitle}</Text>
        <View style={s.featureCta} pointerEvents="none">
          <Text style={s.featureCtaText} numberOfLines={1}>{slide.cta}</Text>
          <Ionicons name="arrow-forward" size={16} color={palette.greenDeep} />
        </View>
      </View>
    </PressScale>
  );
});

const BannerSlide = memo(function BannerSlide({ slide, w, h }: { slide: Extract<HeroSlide, { kind: 'banner' }>; w: number; h: number }) {
  const router = useRouter();
  return (
    <PressScale
      onPress={() => router.push(slide.route as never)}
      haptic="light"
      scaleTo={0.99}
      style={{ width: w, height: h, backgroundColor: colors.card }}
      accessibilityRole="button"
      accessibilityLabel={`${slide.title}. ${slide.cta}`}
    >
      <Image source={{ uri: slide.image }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" transition={250} />
      <View style={s.bannerCta} pointerEvents="none">
        <Text style={s.bannerCtaText}>{slide.cta}</Text>
        <Ionicons name="arrow-forward" size={13} color={colors.ink} />
      </View>
    </PressScale>
  );
});

const PhotoSlide = memo(function PhotoSlide({ slide, w, h }: { slide: Extract<HeroSlide, { kind: 'photo' }>; w: number; h: number }) {
  const router = useRouter();
  return (
    <View style={{ width: w, height: h, backgroundColor: colors.greenFaint }}>
      <Image source={{ uri: slide.image }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" transition={250} />
      <LinearGradient
        pointerEvents="none"
        colors={[alpha(palette.ink, 0), alpha(palette.ink, 0.7)]}
        locations={[0.35, 1]}
        style={StyleSheet.absoluteFill}
      />
      <View style={s.photoCopy}>
        <Text style={[s.eyebrow, { color: palette.greenSoft }]}>{slide.eyebrow}</Text>
        <Text style={[s.title, { color: colors.white }]} numberOfLines={2}>{slide.title}</Text>
        <View style={{ marginTop: spacing.md, alignSelf: 'flex-start' }}>
          <CtaPill label={slide.cta} onDark onPress={() => router.push(slide.route as never)} />
        </View>
      </View>
    </View>
  );
});

/** Round dots; the current one fills lime (owner's mockup). */
function Dot({ i, w, scrollX }: { i: number; w: number; scrollX: SharedValue<number>; color?: string }) {
  const st = useAnimatedStyle(() => ({
    opacity: interpolate(scrollX.value, [(i - 1) * w, i * w, (i + 1) * w], [0, 1, 0], Extrapolation.CLAMP),
  }));
  return (
    <View style={s.dot}>
      <Animated.View style={[StyleSheet.absoluteFill, { borderRadius: 5, backgroundColor: palette.lime }, st]} />
    </View>
  );
}

export function HeroSkeleton({ feature }: { feature?: boolean }) {
  const { w, h } = useHeroSize(feature);
  return <Shimmer width={w} height={h} radius={radius.xl} style={{ marginHorizontal: GUTTER }} />;
}

export default function HeroCarousel({ slides }: { slides: HeroSlide[] }) {
  const reduce = useReduceMotion();
  const { w, h } = useHeroSize(slides.length > 0 && slides.every((sl) => sl.kind === 'feature' || sl.kind === 'banner'));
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
      item.kind === 'feature' ? (
        <FeatureSlide slide={item} w={w} h={h} />
      ) : item.kind === 'banner' ? (
        <BannerSlide slide={item} w={w} h={h} />
      ) : item.kind === 'photo' ? (
        <PhotoSlide slide={item} w={w} h={h} />
      ) : (
        <ToneSlide slide={item} w={w} h={h} />
      ),
    [w, h],
  );

  if (!slides.length) return null;
  // Every slide is dark now (premium look), so the dots are always white.
  const darkDots = false;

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
        <View style={[s.dots, darkDots ? s.dotsOnLight : s.dotsOnDark]} pointerEvents="none">
          {slides.map((sl, i) => (
            <Dot key={sl.key} i={i} w={w} scrollX={scrollX} color={darkDots ? colors.green : colors.white} />
          ))}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  hero: {
    marginHorizontal: GUTTER,
    borderRadius: radius.xl,
    overflow: 'hidden',
    backgroundColor: colors.card,
    ...elevation.e2,
  },
  glow: { position: 'absolute', top: '-30%', right: '-25%' },

  copy: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.lg + 2, paddingTop: spacing.lg + 2, paddingBottom: spacing.xl + 6 },
  eyebrow: { fontFamily: font.bold, fontSize: fs(11.5), letterSpacing: 2.4, textTransform: 'uppercase' },
  title: { ...type.h1, fontFamily: font.extrabold, fontSize: fs(24), lineHeight: fs(29), letterSpacing: -0.4, marginTop: spacing.sm },
  sub: { ...type.small, fontSize: fs(13.5), lineHeight: fs(19), marginTop: spacing.sm },

  spot: { position: 'absolute', top: spacing.lg + 2, right: spacing.lg + 2 },
  titleNarrow: { fontSize: fs(22), lineHeight: fs(27) },
  spotHalo: { position: 'absolute', top: -8, left: -8, right: -8, bottom: -8, borderWidth: 8, borderColor: alpha(palette.white, 0.1) },
  spotPlate: { flex: 1, overflow: 'hidden', backgroundColor: palette.white, borderWidth: 2, borderColor: alpha(palette.lime, 0.6), ...elevation.e3 },
  spotImg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  thumbs: { position: 'absolute', left: spacing.lg + 4, bottom: spacing.xl + 4, flexDirection: 'row', gap: spacing.sm },
  thumb: {
    width: 46, height: 46, borderRadius: radius.md, overflow: 'hidden',
    borderWidth: 1.5, borderColor: alpha(palette.white, 0.7), backgroundColor: colors.card,
  },

  cta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 38,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
  },
  ctaOnLight: { backgroundColor: colors.green },
  ctaOnDark: { backgroundColor: palette.white },
  ctaLime: { alignSelf: 'flex-start', backgroundColor: palette.lime, height: 44, paddingHorizontal: spacing.xl, ...elevation.e2 },
  ctaText: { fontFamily: font.extrabold, fontSize: fs(14.5) },


  bannerCta: {
    position: 'absolute',
    left: spacing.md,
    bottom: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 32,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    ...elevation.e1,
  },
  bannerCtaText: { fontFamily: font.bold, fontSize: fs(12.5), color: colors.ink },

  photoCopy: { position: 'absolute', left: spacing.lg + 2, right: spacing.lg + 2, bottom: spacing.lg + 8 },

  dots: {
    position: 'absolute',
    bottom: spacing.sm,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  dotsOnDark: {},
  dotsOnLight: {},
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: alpha(palette.white, 0.6), overflow: 'hidden' },

  featureCopy: { position: 'absolute', left: spacing.lg + 4, top: 0, bottom: spacing.lg, justifyContent: 'center' },
  featureTitle: {
    fontFamily: font.extrabold, fontStyle: 'italic', fontSize: fs(29), lineHeight: fs(32), letterSpacing: -0.6, color: palette.white,
    textShadowColor: 'rgba(0,0,0,0.35)', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 6,
  },
  featureTitleNarrow: { fontSize: fs(25), lineHeight: fs(28) },
  featureSub: { marginTop: 6, fontFamily: font.medium, fontSize: fs(13), lineHeight: fs(17.5), color: alpha(palette.white, 0.92) },
  featureCta: {
    marginTop: spacing.md, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8,
    height: 40, paddingHorizontal: spacing.lg + 2, borderRadius: radius.pill, backgroundColor: palette.lime,
    shadowColor: palette.lime, shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 3 }, elevation: 3,
  },
  featureCtaText: { fontFamily: font.extrabold, fontSize: fs(14.5), color: palette.greenDeep },
});
