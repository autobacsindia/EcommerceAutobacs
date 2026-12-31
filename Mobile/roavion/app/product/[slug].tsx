/**
 * Product detail — premium launch look (owner approved 2026-11-22): an
 * immersive full-bleed gallery (dots, tap for pinch-zoom), heart, "Watch in
 * reels" chip, overline brand, price block, rating, trust chips and a sticky
 * Add to cart / Buy now bar.
 *
 * The price shown is the server's price. "Add to cart" sends an id and a
 * quantity and nothing else; "Buy now" is the same add followed by the same
 * route to checkout the cart screen uses. What the customer pays is decided
 * entirely by the backend.
 *
 * Trust chips only state what the data proves: "Fits your car" comes from the
 * product's own compatibility list. The delivery date is the SERVER's window for
 * this product (GET /delivery-fees/estimates, from its size class) — the app only
 * formats it; when the read fails the line is simply left out.
 *
 * Around the buy box, as on the website: festival offer price (display mirror of
 * the server's maths, product/festivalOffer.ts), sale countdown, EMI explainer,
 * delivery-fee wording, a waiting list for backorder items, share, and the
 * similar / bought-together / recently-viewed rails.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, RefreshControl, ScrollView, Share, StyleSheet, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { SizedImage } from '../../src/media/SizedImage';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { ApiError } from '../../src/api/client';
import { fetchProduct, fetchProducts, type Product, type Variant } from '../../src/api/catalogue';
import ProductCard from '../../src/components/ProductCard';
import { Photo } from '../../src/components/ui';
import { useReelFeed } from '../../src/reels/useReels';
import { BackInStockButton } from '../../src/product/BackInStockButton';
import { ProductQuestions } from '../../src/questions/ProductQuestions';
import { ProductReviews } from '../../src/reviews/ProductReviews';
import { alpha, colors, elevation, font, inr, palette, radius, spacing, type, fs } from '../../src/theme';
import { useApp, type Garage } from '../../src/store';
import {
  haptic,
  Badge,
  EmptyState,
  ErrorState,
  GlassChip,
  IconButton,
  Overline,
  PremiumButton,
  Price,
  PressScale,
  ProductDetailSkeleton,
  Rating,
  SectionHeader,
  Stripes,
  useToast,
} from '../../src/ui';
import { ZoomViewer } from '../../src/product/ZoomViewer';
import { useSaved } from '../../src/product/useSaved';
import { htmlToText } from '../../src/product/htmlText';
import AboutText from '../../src/product/AboutText';
import { ConsultBanner, QuantityStepper, VehicleCompatibility, WhyChoose } from '../../src/product/ProductInfo';
import { DeliveryEstimateLine, EmiInfo, FestivalTag, SaleCountdown } from '../../src/product/BuyBoxExtras';
import { JoinWaitlistButton } from '../../src/product/JoinWaitlistButton';
import { ComplementaryRail, RecentlyViewedRail, SimilarRail } from '../../src/product/ProductRails';
import { useDeliveryEstimates, useDeliveryFees, useFestivalOffer } from '../../src/product/useProductExtras';
import { recordView } from '../../src/product/useRecentlyViewed';
import { applyFestivalOffer, festivalPriceRange, resolveFestivalSetting, saleEventName } from '../../src/product/festivalOffer';
import { shippingStatement } from '../../src/product/delivery';
import { pickerScrollY, productShareUrl, shareTitle } from '../../src/product/productRules';
import { useFeatureFlags } from '../../src/featureFlags';
import { Pressable, Text } from '../../src/ui/selectable';
import { useDarkStatusBar } from '../../src/ui/BrandBackdrop';

/** True only when the product's own compatibility list names the saved car. */
function fitsCar(p: Product, garage: Garage | null): boolean {
  if (!garage?.make) return false;
  const make = garage.make.trim().toLowerCase();
  const model = garage.model?.trim().toLowerCase();
  return p.fits.some(
    (f) => f.make.trim().toLowerCase() === make && (!model || !f.model || f.model.trim().toLowerCase() === model),
  );
}

function TrustChip({ icon, label, tone = 'plain', onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; tone?: 'green' | 'plain'; onPress?: () => void }) {
  const body = (
    <>
      <Ionicons name={icon} size={15} color={tone === 'green' ? colors.green : colors.ink2} />
      <Text style={[s.trustText, tone === 'green' && { color: colors.green }]} numberOfLines={1}>
        {label}
      </Text>
      {onPress && <Ionicons name="chevron-forward" size={13} color={colors.green} />}
    </>
  );
  const style = [s.trust, tone === 'green' && s.trustGreen];
  return onPress ? (
    <PressScale onPress={onPress} haptic="selection" style={style} accessibilityLabel={label}>
      {body}
    </PressScale>
  ) : (
    <View style={style}>{body}</View>
  );
}

/** Round buttons (40) with their top and bottom gap. */
const TOP_BAR_H = spacing.sm + 40 + spacing.sm;

export default function ProductScreen() {
  useDarkStatusBar();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Square-ish on phones; on a tablet (or a short landscape window) the photo
  // stops at ~55% of the screen so the price and Add to cart stay in view.
  const galleryH = Math.round(Math.min(width, Math.max(320, height * 0.55)));
  const toast = useToast();
  const { addItem, cartBusy, cart, customer, garage } = useApp();
  const [photo, setPhoto] = useState(0);
  const [zoomOpen, setZoomOpen] = useState(false);
  /** True once the page is scrolled past the photos; brings in the solid top bar. */
  const [pastGallery, setPastGallery] = useState(false);
  /** Two labelled buttons with icons do not fit side by side under this width. */
  const narrow = width < 380;
  const [qty, setQty] = useState(1);
  const [added, setAdded] = useState(false);
  const [buying, setBuying] = useState(false);
  /** Chosen option of a `variable` product. Never pre-picked: the customer chooses. */
  const [variantId, setVariantId] = useState<string | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [pickerY, setPickerY] = useState(0);

  const product = useQuery({
    queryKey: ['product', slug],
    queryFn: () => fetchProduct(String(slug)),
    enabled: !!slug,
  });

  const p = product.data;
  /** Pull down to re-read price and stock from the server. */
  const [pulling, setPulling] = useState(false);
  const onPull = async () => {
    setPulling(true);
    try {
      await product.refetch();
    } finally {
      setPulling(false);
    }
  };
  const heart = useSaved(p?.id);
  // Feature switches (Developer head): reels, reviews and saving follow them. Unknown → on.
  const flags = useFeatureFlags();
  const reelsOn = flags?.reels !== false;
  const reviewsOn = flags?.reviews !== false;
  const questionsOn = flags?.questions !== false;
  const savedOn = flags?.saved !== false;
  // Display-only reads around the buy box; each hides itself if it fails.
  const festival = useFestivalOffer();
  const deliveryFees = useDeliveryFees();
  const productId = p?.id;
  const estimateIds = useMemo(() => (productId ? [productId] : []), [productId]);
  const estimates = useDeliveryEstimates(estimateIds);
  // Remember the visit on this phone (ids only) for "Recently viewed".
  useEffect(() => {
    if (productId) void recordView(productId);
  }, [productId]);
  // "More like this" uses the brand, which is the closest signal the list API gives.
  const related = useQuery({
    queryKey: ['related', p?.brand, p?.id],
    queryFn: () => fetchProducts({ brand: p?.brand, limit: 10 }),
    enabled: !!p?.brand,
  });

  // Reels already loaded in the feed that tag this product. Hidden when none.
  const feed = useReelFeed();
  const seenIn = useMemo(() => (p && reelsOn ? feed.reels.filter((r) => r.product?.id === p.id).slice(0, 10) : []), [feed.reels, p, reelsOn]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (product.isLoading || !p) {
    return (
      <>
        <Stack.Screen options={{ headerShown: false }} />
        <View style={s.screen}>
          {product.isLoading ? (
            <ProductDetailSkeleton />
          ) : product.error ? (
            <ErrorState error={product.error} onRetry={() => product.refetch()} />
          ) : (
            <EmptyState
              icon="pricetag-outline"
              title="Product not found"
              body="It may have been removed from the catalogue."
              action={{ label: 'Browse the shop', onPress: () => router.replace('/(tabs)/shop') }}
            />
          )}
          <IconButton icon="chevron-back" label="Go back" onPress={back} style={[s.floatLeft, { top: insets.top + spacing.sm }]} />
        </View>
      </>
    );
  }

  // Options: a variable product cannot be added until one is chosen (the cart
  // API rejects it). Price/stock shown are the server's figures for the option.
  const needsOption = p.productType === 'variable' && p.variants.length > 0;
  const variant: Variant | null = needsOption ? p.variants.find((v) => v.id === variantId) ?? null : null;
  const allOptionsOut = needsOption && p.variants.every((v) => v.stock === 'out');
  const stock = variant ? variant.stock : needsOption ? (allOptionsOut ? 'out' : 'in') : p.stock;
  const soldOut = stock === 'out';
  // Enquiry-only: the cart refuses it, so the shopper joins the waiting list instead.
  const backorder = stock === 'backorder';
  const fits = fitsCar(p, garage);
  const carName = garage ? `${garage.make}${garage.model ? ` ${garage.model}` : ''}` : '';
  // A listed compatibility that does NOT include the saved car — say so, never guess "fits".
  const notListed = !!garage && !fits && p.fits.length > 0;
  const optionName = p.variants[0]?.attribute && p.variants[0].attribute.toLowerCase() !== 'option' ? p.variants[0].attribute.toLowerCase() : 'option';

  /** Tapped Add/Buy without an option: take them to the picker instead of an error. */
  const askForOption = () => {
    haptic.warning();
    // pickerY is measured inside the body block, which starts under the gallery.
    scrollRef.current?.scrollTo({ y: pickerScrollY(galleryH + insets.top + pickerY, insets.top + TOP_BAR_H, spacing.md), animated: true });
    toast.show({ message: `Choose your ${optionName} first`, icon: 'options-outline', duration: 2000 });
  };

  const showAdded = () => {
    setAdded(true);
    toast.show({
      message: 'Added to your cart',
      tone: 'success',
      icon: 'checkmark-circle',
      action: { label: 'View cart', onPress: () => router.push('/(tabs)/cart') },
    });
    setTimeout(() => setAdded(false), 2000);
  };

  const fail = (err: unknown) => {
    haptic.error();
    Alert.alert('Not added', err instanceof ApiError ? err.message : 'Could not add to cart. Please try again.');
  };

  const onAdd = async () => {
    if (needsOption && !variant) return askForOption();
    haptic.light();
    try {
      await addItem(p.id, qty, variant?.id ?? null);
      haptic.success();
      showAdded();
    } catch (err) {
      fail(err);
    }
  };

  const onBuy = async () => {
    if (needsOption && !variant) return askForOption();
    haptic.medium();
    setBuying(true);
    try {
      await addItem(p.id, qty, variant?.id ?? null);
      router.push(customer ? '/checkout' : '/login?next=/checkout');
    } catch (err) {
      fail(err);
    } finally {
      setBuying(false);
    }
  };

  const onHeart = async () => {
    const now = await heart.toggle();
    toast.show({ message: now ? 'Saved' : 'Removed from saved', icon: now ? 'heart' : 'heart-outline', duration: 1600 });
  };

  /*
    Festival offer: an EXTRA % on the selling price of the exact unit (each model can
    have its own choice). Display mirror of the server's maths — cart and checkout
    show the server's quote. Before a model is picked the range is shown in offer
    prices, every model priced with its own choice.
  */
  const unitPrice = variant ? variant.price : needsOption ? null : p.price;
  const festivalOffer =
    festival.offer && unitPrice != null
      ? applyFestivalOffer({ unitPrice, setting: resolveFestivalSetting(p.festival, variant?.id ?? null) }, festival.offer.tiers, festival.offer.code)
      : null;
  const festivalRange =
    festival.offer && needsOption && !variant
      ? festivalPriceRange(
          { ...p.festival, price: p.price, priceMin: p.priceFrom, priceMax: p.priceTo, variants: p.variants.map((v) => ({ _id: v.id, price: v.price })) },
          festival.offer.tiers,
          festival.offer.code,
        )
      : null;
  const shownMrp = variant ? variant.mrp : needsOption ? null : p.mrp;
  // What one unit is shown at (the EMI line works from this; checkout prices the order).
  const shownPrice = festivalOffer ? festivalOffer.finalPrice : unitPrice;
  const deliveryLine = `${shippingStatement(deliveryFees.chargeAtCheckout).toLowerCase()}`;

  const onShare = async () => {
    haptic.selection();
    const url = productShareUrl(p.slug);
    try {
      // iOS shares `url` as a link card; Android only reads `message`.
      await Share.share({ title: shareTitle(p.name), message: `${shareTitle(p.name)}\n${url}`, url });
    } catch {
      // Closed the share sheet or no share target: nothing to report.
    }
  };

  const photos = p.images.length ? p.images : [''];
  const related_ = (related.data?.products ?? []).filter((r) => r.id !== p.id);
  const about = htmlToText(p.description);

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={s.screen}>
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ paddingBottom: insets.bottom + 110 }}
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={32}
          onScroll={(e) => {
            // State changes only when the threshold is crossed, so this costs two renders per visit.
            const past = e.nativeEvent.contentOffset.y > galleryH - TOP_BAR_H;
            if (past !== pastGallery) setPastGallery(past);
          }}
          refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.green} colors={[colors.green]} />}
        >
          {/* Immersive gallery — tap any photo for full-screen pinch-zoom. */}
          <View style={[s.gallery, { height: galleryH + insets.top }]}>
            <ScrollView
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              onMomentumScrollEnd={(e) => setPhoto(Math.round(e.nativeEvent.contentOffset.x / width))}
            >
              {photos.map((uri, i) => (
                <Pressable
                  key={`${uri}-${i}`}
                  onPress={() => uri && setZoomOpen(true)}
                  accessibilityRole="imagebutton"
                  accessibilityLabel={`Photo ${i + 1} of ${photos.length}. Tap to zoom`}
                  style={{ width, height: galleryH + insets.top, paddingTop: insets.top }}
                >
                  <Photo uri={uri} style={{ width, height: galleryH, backgroundColor: 'transparent' }} />
                </Pressable>
              ))}
            </ScrollView>

            {/* Soft fade into the page so the photo never ends on a hard line. */}
            <LinearGradient colors={[alpha(palette.page, 0), colors.bg]} style={s.galleryFade} pointerEvents="none" />

            <View style={s.galleryFoot} pointerEvents="box-none">
              {seenIn.length > 0 ? (
                <GlassChip
                  icon="play"
                  label="Watch in reels"
                  action={seenIn.length > 1 ? `${seenIn.length}` : undefined}
                  onPress={() => router.push({ pathname: '/reels/watch', params: { start: seenIn[0].id } })}
                />
              ) : (
                <View />
              )}
              {photos.length > 1 && (
                <View style={s.dots} accessibilityLabel={`Photo ${photo + 1} of ${photos.length}`}>
                  {photos.length > MAX_DOTS ? (
                    <Text style={s.photoCount}>{photo + 1} / {photos.length}</Text>
                  ) : (
                    photos.map((_, i) => <View key={i} style={[s.dot, i === photo && s.dotOn]} />)
                  )}
                </View>
              )}
            </View>
          </View>

          <View style={s.body}>
            <View style={s.brandRow}>
              <Stripes width={10} height={3} gap={2} />
              {!!p.brand && <Overline>{p.brand}</Overline>}
            </View>
            <Text style={s.title} accessibilityRole="header">{p.name}</Text>

            <View style={s.metaRow}>
              <Rating rating={p.rating} count={p.reviews} />
              {stock === 'low' && <Badge text="Only a few left" tone="red" icon="flame-outline" />}
              {backorder && <Badge text="On backorder" tone="gold" icon="time-outline" />}
              {soldOut && <Badge text={variant ? 'This option is out of stock' : 'Out of stock'} tone="grey" />}
            </View>

            {needsOption && !variant ? (
              <View style={s.fromRow}>
                <Text style={s.fromText}>From</Text>
                <Price price={festivalRange ? festivalRange.min : p.priceFrom} size="lg" brand />
              </View>
            ) : (
              <Price
                price={unitPrice ?? p.price}
                mrp={shownMrp}
                offPercent={variant ? variant.discountPercent : p.discountPercent}
                festivalPrice={festivalOffer?.finalPrice ?? null}
                size="lg" brand
                style={{ marginTop: spacing.lg }}
              />
            )}
            <FestivalTag offer={festivalOffer} label={festival.label} mrp={shownMrp} />
            {festivalRange?.anyOffer && (
              <Text style={s.festivalHint}>
                {festival.label.icon} {festival.label.name.replace(/ offer$/, '')} prices — pick your {optionName} to see its saving
              </Text>
            )}
            <Text style={s.taxNote}>
              {needsOption && !variant ? `Price depends on the ${optionName} you choose · ` : ''}Inclusive of all taxes · {deliveryLine}
              {deliveryFees.offerLive && !soldOut ? (
                <Text style={s.deliveryOffer}>{` · ${saleEventName(deliveryFees.offerCode)}: apply the offer at checkout for ₹0 delivery fees`}</Text>
              ) : null}
            </Text>
            {!soldOut && <DeliveryEstimateLine window={estimates?.[p.id] ?? null} />}
            {/* The time-boxed sale is a simple-product thing; a festival price replaces the clock, as on the website. */}
            {!needsOption && !festivalOffer && <SaleCountdown saleEndsAt={p.saleEndsAt} />}
            {!!p.summary && <Text style={[type.body, s.summary]}>{htmlToText(p.summary)}</Text>}

            {needsOption && (
              <View style={s.picker} onLayout={(e) => setPickerY(e.nativeEvent.layout.y)}>
                <Text style={s.pickerTitle}>
                  Choose {optionName}
                  {variant ? <Text style={s.pickerChosen}>{`  ·  ${variant.label}`}</Text> : null}
                </Text>
                <View style={s.optionWrap}>
                  {p.variants.map((v) => {
                    const on = v.id === variantId;
                    const out = v.stock === 'out';
                    return (
                      <PressScale
                        key={v.id}
                        onPress={() => setVariantId(v.id)}
                        haptic="selection"
                        scaleTo={0.96}
                        style={[s.option, on && s.optionOn, out && s.optionOut]}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: on }}
                        accessibilityLabel={`${v.label}${out ? ', out of stock' : ''}`}
                      >
                        <Text style={[s.optionLabel, on && s.optionLabelOn, out && s.optionLabelOut]} numberOfLines={2}>
                          {v.label}
                        </Text>
                        <Text style={[s.optionPrice, on && { color: colors.green }]}>{out ? 'Out of stock' : inr(v.price)}</Text>
                      </PressScale>
                    );
                  })}
                </View>
              </View>
            )}

            {!soldOut && !backorder && <QuantityStepper qty={qty} onChange={setQty} disabled={cartBusy || buying} />}

            {/* Trust chips — each one is backed by real data. */}
            <View style={s.trustRow}>
              {fits && <TrustChip icon="checkmark-circle" label={`Fits your ${carName}`} tone="green" />}
              {!garage && p.fits.length > 0 && (
                <TrustChip icon="car-sport-outline" label="Check it fits your car" tone="green" onPress={() => router.push('/garage')} />
              )}
              {notListed && (
                <TrustChip icon="help-circle-outline" label={`Not listed for your ${carName}`} onPress={() => router.push('/garage')} />
              )}
              {stock === 'in' && (!needsOption || !!variant) && <TrustChip icon="cube-outline" label="In stock" />}
              {!deliveryFees.chargeAtCheckout && deliveryFees.known && <TrustChip icon="car-outline" label="No delivery fee" tone="green" />}
              {p.returnable && <TrustChip icon="repeat-outline" label="Easy returns" />}
              <TrustChip icon="shield-checkmark-outline" label="Genuine part" />
            </View>

            {/* Hidden until a model is chosen (never on a range) and for items nobody can buy now. */}
            {!soldOut && !backorder && (!needsOption || !!variant) && <EmiInfo price={shownPrice} />}
          </View>

          {/* Alternatives first, while the shopper is still choosing (website order). */}
          <SimilarRail productId={p.id} />

          {seenIn.length > 0 && (
            <View style={s.section}>
              <SectionHeader overline="As seen on" title="Autobacs reels" stripes />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.reelRow}>
                {seenIn.map((r) => (
                  <PressScale
                    key={r.id}
                    haptic="selection"
                    onPress={() => router.push({ pathname: '/reels/watch', params: { start: r.id } })}
                    style={s.reelThumb}
                    accessibilityLabel={`Reel by ${r.creator.name}`}
                  >
                    {/* No poster on R2 reels yet: fall back to the product photo. */}
                    {(r.posterUrl || r.product?.image) ? (
                      <SizedImage uri={r.posterUrl || r.product?.image} size={140} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
                    ) : null}
                    <LinearGradient colors={[alpha(palette.ink, 0), colors.scrimStrong]} style={s.reelScrim} pointerEvents="none" />
                    <View style={s.reelPlay}>
                      <Ionicons name="play" size={13} color={colors.white} />
                    </View>
                    <Text style={s.reelBy} numberOfLines={1}>{r.creator.name}</Text>
                  </PressScale>
                ))}
              </ScrollView>
            </View>
          )}

          <View style={s.body}>
            {!!about && (
              <View style={s.block}>
                <Overline>Overview</Overline>
                <Text style={[type.h2, { marginTop: 4 }]}>About this product</Text>
                <AboutText text={about} />
              </View>
            )}

            {p.features.length > 0 && (
              <View style={s.block}>
                <Overline>Highlights</Overline>
                <Text style={[type.h2, { marginTop: 4 }]}>Key features</Text>
                <View style={s.featureCard}>
                  {p.features.map((f, i) => (
                    <View key={i} style={[s.bullet, i < p.features.length - 1 && s.bulletLine]}>
                      <View style={s.bulletDot}>
                        <Ionicons name="checkmark" size={12} color={colors.green} />
                      </View>
                      <Text style={[type.body, { flex: 1 }]}>{f}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            <WhyChoose product={p} />

            {p.specs.length > 0 && (
              <View style={s.block}>
                <Overline>Details</Overline>
                <Text style={[type.h2, { marginTop: 4 }]}>Specifications</Text>
                <View style={s.featureCard}>
                  {p.specs.map((sp, i) => (
                    <View key={`${sp.key}-${i}`} style={[s.specRow, i < p.specs.length - 1 && s.bulletLine]}>
                      <Text style={s.specKey}>{sp.key}</Text>
                      <Text style={s.specVal}>{sp.value}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {p.packageContents.length > 0 && (
              <View style={s.block}>
                <Overline>In the box</Overline>
                <Text style={[type.h2, { marginTop: 4 }]}>What you get</Text>
                <View style={s.featureCard}>
                  {p.packageContents.map((c, i) => (
                    <View key={i} style={[s.bullet, i < p.packageContents.length - 1 && s.bulletLine]}>
                      <Ionicons name="cube-outline" size={16} color={colors.green} style={{ marginTop: 2 }} />
                      <Text style={[type.body, { flex: 1 }]}>{c}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}

            <VehicleCompatibility product={p} />

            <ConsultBanner productName={p.name} />

            <View style={s.assure}>
              {[
                { icon: 'shield-checkmark-outline' as const, title: 'Genuine', text: 'From the brand' },
                // Only promise returns when this product's own policy allows them.
                ...(p.returnable ? [{ icon: 'repeat-outline' as const, title: 'Returns', text: 'Hassle-free' }] : []),
                { icon: 'headset-outline' as const, title: 'Fitment', text: 'Expert help' },
              ].map((a) => (
                <View key={a.title} style={s.assureItem}>
                  <Ionicons name={a.icon} size={20} color={colors.green} />
                  <Text style={s.assureTitle}>{a.title}</Text>
                  <Text style={s.assureText}>{a.text}</Text>
                </View>
              ))}
            </View>
          </View>

          {reviewsOn ? <ProductReviews productId={p.id} productName={p.name} slug={p.slug} /> : null}

          {questionsOn ? <ProductQuestions productId={p.id} productName={p.name} slug={p.slug} /> : null}

          <ComplementaryRail productId={p.id} />

          {related_.length > 0 && (
            <View style={s.section}>
              <SectionHeader
                overline={p.brand || 'More'}
                title="More from this brand"
                stripes
                actionLabel={p.brand ? 'See all' : undefined}
                onAction={p.brand ? () => router.push({ pathname: '/brand/[name]', params: { name: p.brand } }) : undefined}
              />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.lg, gap: spacing.md }}>
                {related_.map((r) => <ProductCard key={r.id} product={r} />)}
              </ScrollView>
            </View>
          )}

          <RecentlyViewedRail excludeId={p.id} />
        </ScrollView>

        {/* Past the photos the round buttons would float over the description and
            cover its words, so a solid bar comes in behind them. */}
        {pastGallery && <View pointerEvents="none" style={[s.topBar, { height: insets.top + TOP_BAR_H }]} />}

        {/* Floating chrome over the gallery */}
        <IconButton icon="chevron-back" label="Go back" onPress={back} style={[s.floatLeft, { top: insets.top + spacing.sm }]} />
        <View style={[s.floatRight, { top: insets.top + spacing.sm }]}>
          <IconButton icon="share-outline" label="Share this product" onPress={onShare} />
          {savedOn ? (
            <IconButton
              icon={heart.saved ? 'heart' : 'heart-outline'}
              color={heart.saved ? colors.red : undefined}
              label={heart.saved ? 'Remove from saved' : 'Save this product'}
              onPress={onHeart}
            />
          ) : null}
          <IconButton
            icon="bag-handle-outline"
            label={`Cart, ${cart.totalItems} items`}
            onPress={() => router.push('/(tabs)/cart')}
            badge={cart.totalItems}
          />
        </View>

        {/* Sticky buy bar */}
        <View style={[s.bar, { paddingBottom: Math.max(insets.bottom, spacing.md) }]}>
          {soldOut ? (
            <View style={s.soldOut} accessibilityLiveRegion="polite">
              <View style={{ flex: 1 }}>
                <Text style={s.soldOutTitle}>{variant ? 'This option is sold out' : 'Currently out of stock'}</Text>
                <Text style={s.soldOutText}>
                  {needsOption && !allOptionsOut ? `Try another ${optionName} above.` : 'Our specialists can suggest an alternative.'}
                </Text>
              </View>
              {/* A specific item to wait for (the product, or the chosen option): offer the alert. */}
              {!needsOption || variant ? (
                <BackInStockButton productId={p.id} variantId={variant?.id ?? null} slug={p.slug} />
              ) : (
                <PremiumButton label="Shop similar" variant="outline" size="sm" onPress={() => router.push('/(tabs)/shop')} haptic={false} />
              )}
            </View>
          ) : backorder ? (
            <View style={s.soldOut} accessibilityLiveRegion="polite">
              <View style={{ flex: 1 }}>
                <Text style={s.soldOutTitle}>On backorder</Text>
                <Text style={s.soldOutText}>Our team will call you.</Text>
              </View>
              <JoinWaitlistButton productId={p.id} variantId={variant?.id ?? null} slug={p.slug} />
            </View>
          ) : (
            <>
              <PremiumButton
                label={added ? 'Added' : needsOption && !variant ? `Choose ${optionName}` : 'Add to cart'}
                icon={narrow ? undefined : added ? 'checkmark' : needsOption && !variant ? 'options-outline' : 'bag-add-outline'}
                variant="outline"
                onPress={onAdd}
                disabled={buying}
                loading={cartBusy && !buying}
                haptic={false}
                style={[{ flex: 1 }, narrow && { paddingHorizontal: spacing.md }]}
              />
              <PremiumButton
                label="Buy now"
                icon={narrow ? undefined : 'flash'}
                variant="green"
                onPress={onBuy}
                disabled={cartBusy}
                loading={buying}
                haptic={false}
                style={[{ flex: 1 }, narrow && { paddingHorizontal: spacing.md }]}
              />
            </>
          )}
        </View>

        {zoomOpen && <ZoomViewer photos={photos.filter(Boolean)} index={photo} visible onClose={() => setZoomOpen(false)} />}
      </View>
    </>
  );
}

/** More photos than this shows "3 / 12": a long row of dots ran off the edge. */
const MAX_DOTS = 6;

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  gallery: { backgroundColor: colors.card },
  galleryFade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 56 },
  galleryFoot: {
    position: 'absolute', left: spacing.lg, right: spacing.lg, bottom: spacing.md,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
  },
  dots: { flexDirection: 'row', gap: 5, alignItems: 'center' },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.chrome },
  dotOn: { backgroundColor: colors.ink, width: 18 },
  photoCount: {
    fontFamily: font.bold, fontSize: fs(11), color: colors.ink, overflow: 'hidden',
    paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: alpha(colors.card, 0.85),
  },

  topBar: {
    position: 'absolute', top: 0, left: 0, right: 0,
    backgroundColor: colors.card,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line,
  },
  floatLeft: { position: 'absolute', left: spacing.lg },
  floatRight: { position: 'absolute', right: spacing.lg, flexDirection: 'row', gap: spacing.sm },

  body: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { ...type.h1, marginTop: spacing.xs },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.sm, flexWrap: 'wrap' },
  taxNote: { ...type.caption, color: colors.muted, marginTop: spacing.xs },
  deliveryOffer: { fontFamily: font.semibold, color: colors.red },
  festivalHint: { fontFamily: font.semibold, fontSize: fs(12.5), color: colors.red, marginTop: spacing.xs },
  fromRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, marginTop: spacing.lg },
  fromText: { fontFamily: font.medium, fontSize: fs(14), color: colors.muted, marginBottom: 4 },
  summary: { marginTop: spacing.md, color: colors.ink2 },

  picker: { marginTop: spacing.lg },
  pickerTitle: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  pickerChosen: { fontFamily: font.regular, color: colors.muted },
  optionWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  option: {
    minWidth: 96, maxWidth: '100%', minHeight: 56, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, justifyContent: 'center',
  },
  optionOn: { borderColor: colors.green, borderWidth: 2, backgroundColor: colors.greenFaint },
  optionOut: { backgroundColor: colors.page },
  optionLabel: { fontFamily: font.medium, fontSize: fs(13.5), color: colors.ink },
  optionLabelOn: { fontFamily: font.semibold, color: colors.green },
  optionLabelOut: { color: colors.muted, textDecorationLine: 'line-through' },
  optionPrice: { fontFamily: font.semibold, fontSize: fs(12.5), color: colors.ink2, marginTop: 2 },

  specRow: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.md },
  specKey: { width: '40%', fontFamily: font.medium, fontSize: fs(13.5), color: colors.muted },
  specVal: { flex: 1, fontFamily: font.medium, fontSize: fs(13.5), color: colors.ink },

  soldOut: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  soldOutTitle: { fontFamily: font.semibold, fontSize: fs(14), color: colors.ink },
  soldOutText: { ...type.caption, color: colors.muted },

  trustRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.lg },
  trust: {
    flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: spacing.md, height: 34,
    borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line,
  },
  trustGreen: { backgroundColor: colors.greenSoft, borderColor: colors.greenSoft },
  trustText: { fontFamily: font.medium, fontSize: fs(12.5), color: colors.ink2 },

  section: { marginTop: spacing.xl },
  reelRow: { paddingHorizontal: spacing.lg, gap: spacing.sm },
  reelThumb: { width: 104, height: 184, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.carbon, justifyContent: 'flex-end' },
  reelScrim: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 80 },
  reelPlay: {
    position: 'absolute', top: 8, right: 8, width: 26, height: 26, borderRadius: 13,
    backgroundColor: colors.glassDark, alignItems: 'center', justifyContent: 'center',
  },
  reelBy: { fontFamily: font.bold, fontSize: fs(11), color: colors.white, padding: spacing.sm },

  block: { marginTop: spacing.xl },
  featureCard: {
    marginTop: spacing.md, backgroundColor: colors.card, borderRadius: radius.lg,
    borderWidth: 1, borderColor: colors.line, paddingHorizontal: spacing.lg,
  },
  bullet: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start', paddingVertical: spacing.md },
  bulletLine: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  bulletDot: {
    width: 20, height: 20, borderRadius: 10, backgroundColor: colors.greenSoft,
    alignItems: 'center', justifyContent: 'center', marginTop: 1,
  },

  assure: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl },
  assureItem: {
    flex: 1, alignItems: 'center', gap: 2, paddingVertical: spacing.lg, borderRadius: radius.lg,
    backgroundColor: colors.greenFaint,
  },
  assureTitle: { fontFamily: font.semibold, fontSize: fs(13), color: colors.ink, marginTop: spacing.xs },
  assureText: { fontFamily: font.regular, fontSize: fs(11.5), color: colors.muted },

  bar: {
    position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', alignItems: 'center',
    gap: spacing.md, backgroundColor: colors.card, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line,
    paddingHorizontal: spacing.lg, paddingTop: spacing.md, ...elevation.e3,
  },
});
