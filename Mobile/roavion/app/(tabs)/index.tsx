/**
 * Home — owner's final mockup (2026-12-13): a deep green header with the
 * website's logo, search / updates / cart, "Deliver to …", a white search bar
 * with "Select Vehicle", and the category icons; then a full-bleed photo hero,
 * the reels row (stories and reel cards together), "Shop by Category" photo
 * tiles and the "Today's Deals" bar, followed by the product rails. Rexa floats
 * over the tab bar (mounted in the tabs layout).
 *
 * Every row is live catalogue data except the hero's lifestyle photos. A row
 * with nothing in it is not rendered, and while data loads each row shows a
 * skeleton. Nothing here computes a price: cards show what the server sent.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { Animated, RefreshControl, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueries } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { fetchActiveBanner, fetchCategories, fetchOffers, fetchProducts, type Category } from '../../src/api/catalogue';
import { HomeHeader } from '../../src/components/AppHeader';
import CategoryIcons from '../../src/home/CategoryIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import ScrollTopButton from '../../src/components/ScrollTopButton';
import { RexaLauncher } from '../../src/rexa';
import { useHeaderScroll, useScrollToTop } from '../../src/components/useHeaderScroll';
import HeroCarousel, { type HeroSlide } from '../../src/home/HeroCarousel';
import ShopTheReel from '../../src/home/ShopTheReel';
import ProductRail from '../../src/home/ProductRail';
import BrandStrip from '../../src/home/BrandStrip';
import CategoryPhotos from '../../src/home/CategoryPhotos';
import DealsBar from '../../src/home/DealsBar';
import { RecentlyViewedRail } from '../../src/product/ProductRails';
import { useChristmasLook } from '../../src/home/useChristmasLook';
import { colors, font, forest, radius, spacing, type, fs } from '../../src/theme';
import { PressScale, Stripes } from '../../src/ui';
import { useApp } from '../../src/store';
import { useFeature } from '../../src/featureFlags';
import { Text } from '../../src/ui/selectable';

/** Map a web banner link to an app route; anything unknown opens the offers list. */
function bannerRoute(linkPath?: string | null): string {
  const path = (linkPath || '/offers').split('?')[0].replace(/\/+$/, '');
  const product = path.match(/^\/products?\/([^/]+)$/);
  if (product) return `/product/${product[1]}`;
  const category = path.match(/^\/(?:category|categories)\/([^/]+)$/);
  if (category) return `/category/${category[1]}`;
  return '/category/offers';
}

/** Rexa floats just above the tab bar (the screen already ends at the bar). */
const REXA_BOTTOM = 12;

const HERO_UPGRADE = require('../../assets/hero-upgrade.jpg');
const HERO_CHRISTMAS = require('../../assets/hero-christmas.webp');
const HERO_VEHICLE = require('../../assets/hero-vehicle.webp');

/**
 * Hero slides (owner's final mockup, 2026-12-13): full-bleed photo banners —
 * "Upgrade Your Drive", the admin's promo banner when one is on, the website's
 * Christmas banner while the festival theme is live, and "Parts that fit your
 * car". Words only; no price or discount is stated here.
 */
function buildHeroSlides(input: {
  banner: { image: string; title: string; route: string } | null;
  christmas: boolean;
  car: { name: string; route: string } | null;
}): HeroSlide[] {
  const out: HeroSlide[] = [
    {
      kind: 'feature', key: 'upgrade', image: HERO_UPGRADE, title: 'Upgrade Your', accent: 'Drive',
      subtitle: 'Premium car parts & accessories for every journey.', cta: 'Explore Now', route: '/(tabs)/shop',
    },
  ];
  if (input.banner) {
    out.push({ kind: 'banner', key: 'banner', image: input.banner.image, title: input.banner.title, cta: 'Shop the offer', route: input.banner.route });
  }
  if (input.christmas) {
    out.push({
      kind: 'feature', key: 'christmas', image: HERO_CHRISTMAS, title: 'Merry', accent: 'Christmas',
      subtitle: 'Gift your ride an upgrade this season.', cta: 'Shop now', route: '/category/offers',
    });
  }
  out.push({
    kind: 'feature', key: 'vehicle', image: HERO_VEHICLE, title: 'Parts that fit your', accent: input.car ? input.car.name : 'car',
    subtitle: input.car ? 'Only the upgrades made for it.' : 'Pick your make and model, see only what fits.',
    cta: input.car ? 'Find my parts' : 'Select Vehicle', route: input.car ? input.car.route : '/garage',
  });
  return out;
}

/** Shown instead of "Fits your car" until a car is saved. */
function AddCarPrompt() {
  const router = useRouter();
  return (
    <PressScale onPress={() => router.push('/garage')} haptic="light" style={s.addCar} accessibilityLabel="Add your car to see parts that fit">
      <View style={s.addCarIcon}>
        <Ionicons name="car-sport" size={22} color={colors.white} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={s.addCarTitle}>Add your car</Text>
        <Text style={s.addCarBody}>See only the parts that fit it.</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.green} />
    </PressScale>
  );
}

export default function HomeScreen() {
  // Feature switch "Reels" (Developer head): no reels strip while it is off.
  const reelsOn = useFeature('reels');
  const router = useRouter();
  const { garage } = useApp();
  const insets = useSafeAreaInsets();
  const scroller = useRef<ScrollViewInstance>(null);
  const [refreshing, setRefreshing] = useState(false);

  const { onScroll, showTop } = useHeaderScroll(0);
  const scrollToTop = useScrollToTop(scroller);

  const [categories, deals, newest, popular, forMyCar, banner] = useQueries({
    queries: [
      { queryKey: ['categories'], queryFn: () => fetchCategories() },
      { queryKey: ['home', 'deals'], queryFn: () => fetchOffers(14) },
      { queryKey: ['home', 'new'], queryFn: () => fetchProducts({ sort: '-createdAt', limit: 12 }) },
      { queryKey: ['home', 'popular'], queryFn: () => fetchProducts({ sort: '-salesScore', limit: 12 }) },
      {
        queryKey: ['home', 'garage', garage?.make, garage?.model],
        queryFn: () => fetchProducts({ vehicleMake: garage?.make, vehicleModel: garage?.model, limit: 12 }),
        enabled: !!garage?.make,
      },
      { queryKey: ['home', 'banner'], queryFn: () => fetchActiveBanner(), staleTime: 5 * 60_000 },
    ],
  });

  const topCategories: Category[] = useMemo(
    () => (categories.data ?? []).filter((c) => !c.parentId),
    [categories.data],
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([categories.refetch(), deals.refetch(), newest.refetch(), popular.refetch(), banner.refetch()]);
    setRefreshing(false);
  }, [categories, deals, newest, popular, banner]);

  const carName = garage ? garage.model || garage.make : null;
  const carQuery = garage
    ? `/search?vehicleMake=${encodeURIComponent(garage.make)}${garage.model ? `&vehicleModel=${encodeURIComponent(garage.model)}` : ''}`
    : null;

  const christmas = useChristmasLook();
  const heroSlides: HeroSlide[] = useMemo(() => {
    const b = banner.data;
    const image = b ? b.mobileImageUrl || b.imageUrl : null;
    return buildHeroSlides({
      banner: b && image ? { image, title: b.title || "Today's offers", route: bannerRoute(b.linkPath) } : null,
      christmas,
      car: carName && carQuery ? { name: carName, route: carQuery } : null,
    });
  }, [banner.data, christmas, carName, carQuery]);

  return (
    <View style={s.screen}>
      <Animated.ScrollView
        ref={scroller}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: spacing.xxxl }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.green} colors={[colors.green]} />}
      >
        <HomeHeader>
          <CategoryIcons categories={topCategories} loading={categories.isLoading} />
        </HomeHeader>

        <View style={{ marginTop: spacing.lg }}>
          {/* The photo slides ship with the app, so the hero never waits on the network; the admin banner joins when it loads. */}
          <HeroCarousel slides={heroSlides} />
        </View>

        {reelsOn ? <ShopTheReel /> : null}

        <CategoryPhotos categories={topCategories} loading={categories.isLoading} />

        <DealsBar style={{ marginTop: spacing.xl }} />

        {carName && carQuery ? (
          <ProductRail
            overline="Fits your car"
            title={`Made for your ${carName}`}
            products={forMyCar.data?.products ?? []}
            loading={forMyCar.isLoading}
            onSeeAll={() => router.push(carQuery as never)}
          />
        ) : (
          <>
            <AddCarPrompt />
            <ProductRail overline="Most bought" title="Best sellers" products={popular.data?.products ?? []} loading={popular.isLoading} ranked />
          </>
        )}

        <ProductRail
          overline="Limited time"
          title="Today's deals"
          products={deals.data ?? []}
          loading={deals.isLoading}
          onSeeAll={() => router.push('/category/offers')}
        />

        <BrandStrip />

        {/* With a car saved, Popular wasn't shown above — show it here as best sellers. */}
        {carName && (
          <ProductRail overline="Most bought" title="Best sellers" products={popular.data?.products ?? []} loading={popular.isLoading} ranked />
        )}

        <ProductRail
          overline="Just in"
          title="New arrivals"
          products={newest.data?.products ?? []}
          loading={newest.isLoading}
          onSeeAll={() => router.push('/(tabs)/shop')}
        />

        {/* Products this phone opened lately (hidden until there are some). */}
        <RecentlyViewedRail />

        <View style={s.signoff}>
          <Stripes />
          <Text style={s.signoffText}>Genuine parts · Delivered across India</Text>
        </View>
      </Animated.ScrollView>

      {/* The green band scrolls away; keep the clock and battery on green. */}
      <View pointerEvents="none" style={[s.statusScrim, { height: insets.top }]} />
      <ScrollTopButton visible={showTop} onPress={scrollToTop} bottom={REXA_BOTTOM + 74} />
      <RexaLauncher bottom={REXA_BOTTOM} />
    </View>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.screen },
  statusScrim: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: forest.top },

  addCar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    marginHorizontal: spacing.lg,
    marginTop: spacing.xl,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.greenFaint,
    borderWidth: 1,
    borderColor: colors.greenSoft,
  },
  addCarIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addCarTitle: { ...type.h3 },
  addCarBody: { ...type.small, marginTop: 1 },

  signoff: { alignItems: 'center', gap: spacing.sm, marginTop: spacing.xxxl },
  signoffText: { fontFamily: font.medium, fontSize: fs(12), color: colors.muted },
});
