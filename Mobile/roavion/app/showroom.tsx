/**
 * 3D garage — the customer's own vehicle stands in a garage that fills the
 * whole screen. Turn it, change its wheels and tyres (the main thing people
 * change, so the first tab), fit parts from the strip at the bottom, then buy
 * the build. "Change" in the header goes to My garage to switch vehicle.
 *
 * The car on the stage is a SAMPLE drawing (see src/garage/showroom); the parts
 * in the strip are real products that fit the car, read from the shop.
 *
 * This is the one deliberately dark screen in the app: the controls float over
 * a lit garage, the way a showroom configurator does (owner, 2026-11-28).
 *
 * Money rule: this screen shows each product's own server price and nothing
 * else. It never adds prices up — the build's total exists only in the cart.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentProps } from 'react';
import { FlatList, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { fetchCart } from '../src/api/cart';
import { fetchProducts, type Product } from '../src/api/catalogue';
import { Photo } from '../src/components/ui';
import { defaultLook, displacedBy, fittedSlotKeys, paintHex, partCount, planCart, type Build, type BuildPart, type PartLook } from '../src/garage/build';
import Showroom3D from '../src/garage/showroom/Showroom3D';
import { showroomModel } from '../src/garage/showroom/models';
import { STAGE_BG } from '../src/garage/showroom/showroomHtml';
import { useLightStatusBar } from '../src/ui/BrandBackdrop';
import {
  DEFAULT_SHOWROOM_CAR, findSlot, MORE_MODELS_NOTE, PART_FINISHES, showroomCarBySlug, showroomCarFor, SLOT_GROUPS, slotsInGroup, type Slot, type SlotGroup,
} from '../src/garage/slots';
import { buyBuild, buyHadProblems, buySummary, looksNote, skipNote } from '../src/garage/buyBuild';
import { useBuild } from '../src/garage/useBuild';
import { useEngineSound } from '../src/garage/useEngineSound';
import { useGarage3d } from '../src/featureFlags';
import {
  isStockWheels, pickDesign, setWheelField, TYRE_TYPES, WHEEL_DESIGNS, WHEEL_FINISHES, WHEEL_SIZES, wheelSummary,
  type WheelChoice, type WheelField, type WheelSetup,
} from '../src/garage/wheels';
import { useApp } from '../src/store';
import { alpha, colors, font, inr, radius, spacing, type, fs } from '../src/theme';
import { EmptyState, IconButton, PremiumButton, PressScale, Sheet, StripeLoader, Stripes, useReduceMotion, useToast } from '../src/ui';
import { Text } from '../src/ui/selectable';

const PAGE = 20;
const CARD_W = 128;
/** The colour picker sits beside the part slots, but it is not a part. */
const PAINT = 'paint';
const HEADER_H = 56;

/** Wheels come first: the main thing customers change. Not a shop category: a look in versions. */
type Tab = 'wheels' | SlotGroup;
const TABS: { key: Tab; label: string }[] = [{ key: 'wheels', label: 'Wheels' }, ...SLOT_GROUPS];
/** The scene's camera stop for every wheel choice. */
const WHEELS_FOCUS = 'wheels';
const WHEEL_STEPS: { key: string; field: WheelField; label: string; options: WheelChoice<string | number>[] }[] = [
  { key: 'wheel-design', field: 'design', label: 'Wheel design', options: WHEEL_DESIGNS },
  { key: 'wheel-finish', field: 'finish', label: 'Wheel finish', options: WHEEL_FINISHES },
  { key: 'wheel-size', field: 'size', label: 'Wheel size', options: WHEEL_SIZES },
  { key: 'wheel-tyre', field: 'tyre', label: 'Tyres', options: TYRE_TYPES },
];
const FINISH_HEX: Record<string, string> = Object.fromEntries(WHEEL_FINISHES.map((f) => [f.key, f.hex]));

const toPart = (p: Product): BuildPart => ({
  productId: p.id,
  slug: p.slug,
  // Kept short: the build is stored on the phone, where space is tight.
  name: p.name.slice(0, 70),
  image: p.image,
  needsOption: p.productType === 'variable',
});

/** Switched off (src/features.ts): an old link or notification lands on My garage instead. */
export default function ShowroomRoute() {
  const GARAGE_3D = useGarage3d();
  if (!GARAGE_3D) return <Redirect href="/garage" />;
  return <ShowroomScreen />;
}

function ShowroomScreen() {
  useLightStatusBar();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const reduce = useReduceMotion();
  const { height, width } = useWindowDimensions();
  const params = useLocalSearchParams<{ car?: string }>();
  const { cart, addItem, refreshCart, garage } = useApp();
  // The car asked for, else the customer's own vehicle when it has a 3D garage, else the sample car.
  const car = showroomCarBySlug(params.car) ?? showroomCarFor(garage?.make, garage?.model) ?? DEFAULT_SHOWROOM_CAR;
  const model = showroomModel(car.slug);

  const { build, loaded, fit, remove, takeOff, look, paint, wheels: setWheels, variant, clear } = useBuild(car);
  const variantInfo = car.variants.find((v) => v.key === build.variant) ?? car.variants[0];
  const carTitle = [car.make, car.model, car.variants.length > 1 ? variantInfo?.label : null].filter(Boolean).join(' ');

  const [group, setGroup] = useState<Tab>('wheels');
  const [choice, setChoice] = useState<string>(WHEEL_STEPS[0].key);
  const [stage, setStage] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  /** Set synchronously on the first tap, so a second tap in the same frame is ignored. */
  const buying = useRef(false);
  /** The last "Buy this build" result line; cleared when the build changes. */
  const [lastBuy, setLastBuy] = useState<{ build: Build; text: string; problems: boolean; refused: Record<string, string> } | null>(null);
  const [panelH, setPanelH] = useState(0);
  // Stage extras: night mode, the before/after (stock) view, and the camera tour.
  const [night, setNight] = useState(false);
  const [stockView, setStockView] = useState(false);
  const [tour, setTour] = useState<{ n: number; keys: string[] } | null>(null);
  // The camera closes in on the part being browsed or just fitted; "Whole car" steps back.
  // n re-runs the glide when the part stays the same (a second version fitted).
  // The garage opens on the whole car; the first browse or fit closes in.
  const [zoom, setZoom] = useState({ whole: true, n: 0 });
  const zoomIn = useCallback(() => setZoom((z) => ({ whole: false, n: z.n + 1 })), []);

  /** What the ‹ › arrows step through in this group: colours first under Style, then the slots. */
  const choices = useMemo(
    () =>
      group === 'wheels'
        ? WHEEL_STEPS.map((w) => ({ key: w.key, label: w.label }))
        : [...(group === 'style' ? [{ key: PAINT, label: 'Colours' }] : []), ...slotsInGroup(car, group).map((s) => ({ key: s.key, label: s.label }))],
    [car, group],
  );
  const index = Math.max(0, choices.findIndex((c) => c.key === choice));
  const current = choices[index];
  const wheelStep = WHEEL_STEPS.find((w) => w.key === current?.key) ?? null;
  const slot = current && current.key !== PAINT && !wheelStep ? findSlot(car, current.key) : null;
  const customWheels = !isStockWheels(build.wheels);
  const partFocus = wheelStep ? WHEELS_FOCUS : current?.key ?? PAINT;
  // Browsing to another part closes in on it, even after "Whole car" (not on opening).
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) zoomIn();
    opened.current = true;
  }, [partFocus, zoomIn]);

  /** A finish, size or tyre picked on stock wheels starts from a design, so the tap always shows. */
  const pickWheel = useCallback(
    (field: WheelField, value: string | number) => {
      let next: WheelSetup = build.wheels;
      if (field === 'design') next = pickDesign(next, value as WheelSetup['design']);
      else {
        if (isStockWheels(next)) next = pickDesign(next, 'six-spoke');
        next = setWheelField(next, field, value);
      }
      setWheels(next);
      zoomIn();
    },
    [build.wheels, setWheels, zoomIn],
  );

  /** On the car: every part with a look or a product. Only products can go in the cart. */
  const fitted = useMemo(() => fittedSlotKeys(car, build), [car, build]);
  const count = partCount(build);
  const hex = paintHex(car, build);

  const products = useQuery({
    queryKey: ['showroom', car.slug, slot?.key],
    queryFn: () => fetchProducts({ category: slot?.key, vehicleMake: car.make, vehicleModel: car.model, limit: PAGE }),
    enabled: !!slot,
  });

  const pickGroup = useCallback(
    (g: Tab) => {
      setGroup(g);
      setChoice(g === 'wheels' ? WHEEL_STEPS[0].key : g === 'style' ? PAINT : slotsInGroup(car, g)[0]?.key ?? PAINT);
    },
    [car],
  );
  const step = useCallback(
    (by: number) => {
      const next = choices[(index + by + choices.length) % choices.length];
      if (next) setChoice(next.key);
    },
    [choices, index],
  );

  const onFit = useCallback(
    (s: Slot, p: Product) => {
      const pushedOut = displacedBy(car, build, s.key)
        .map((k) => findSlot(car, k)?.label)
        .filter(Boolean);
      fit(s.key, toPart(p));
      zoomIn();
      if (pushedOut.length) {
        toast.show({ message: `${s.label} fitted. ${pushedOut.join(' and ')} removed — they can't go on together.`, icon: 'swap-horizontal' });
      }
    },
    [car, build, fit, toast, zoomIn],
  );

  /** Pick a part's version or finish: it goes on the car at once (no product needed to try it). */
  const onLook = useCallback(
    (sl: Slot, change: Partial<PartLook>) => {
      const pushedOut = displacedBy(car, build, sl.key)
        .map((k) => findSlot(car, k)?.label)
        .filter(Boolean);
      look(sl.key, change);
      zoomIn();
      if (pushedOut.length) {
        toast.show({ message: `${sl.label} fitted. ${pushedOut.join(' and ')} removed — they can't go on together.`, icon: 'swap-horizontal' });
      }
    },
    [car, build, look, toast, zoomIn],
  );

  /** A part tapped on the car opens its list in the strip (and the camera glides to it). */
  const onPick = useCallback(
    (key: string) => {
      if (key === WHEELS_FOCUS) {
        setGroup('wheels');
        setChoice(WHEEL_STEPS[0].key);
        return;
      }
      const picked = findSlot(car, key);
      if (!picked) return;
      setGroup(picked.group);
      setChoice(picked.key);
    },
    [car],
  );
  const startTour = useCallback(() => {
    const keys = customWheels ? [WHEELS_FOCUS, ...fitted] : fitted;
    if (keys.length === 0) {
      toast.show({ message: 'Fit a part or change the wheels first, then take the tour.', icon: 'construct-outline' });
      return;
    }
    setStockView(false);
    setTour((t) => ({ n: (t?.n ?? 0) + 1, keys }));
  }, [fitted, customWheels, toast]);
  const onTourEnd = useCallback(() => setTour(null), []);

  const onReady = useCallback(() => setStage('ready'), []);
  // The Hilux idles while the garage is open; stops when the customer leaves.
  const { muted: engineMuted, toggleMute: toggleEngineMute } = useEngineSound(stage === 'ready');
  const onFailed = useCallback(() => setStage('failed'), []);
  const onPanelLayout = useCallback((e: LayoutChangeEvent) => setPanelH(Math.round(e.nativeEvent.layout.height)), []);

  const plan = useMemo(() => planCart(car, build, cart.items.map((i) => i.productId)), [car, build, cart.items]);

  // A result describes the build it was run on; any change to the build makes it stale.
  const bought = lastBuy?.build === build ? lastBuy : null;
  // Parts still to buy, minus the ones the server just refused (tapping again would only fail again).
  const toBuy = plan.add.filter((p) => !bought?.refused[p.productId]);


  /**
   * "Buy this build": put every fitted product in the cart, one part at a time,
   * each confirmed by the server before the next. The cart is read from the
   * server first, so a part already there (an earlier tap, or an add whose reply
   * was lost) is skipped rather than doubled. No price is computed here.
   */
  const buyThisBuild = useCallback(async () => {
    if (buying.current) return;
    buying.current = true;
    setAdding(true);
    try {
      let inCart: string[];
      try {
        inCart = (await fetchCart()).items.map((i) => i.productId);
      } catch {
        toast.show({ message: "Couldn't reach the shop. Nothing was added — check your connection and try again.", tone: 'error' });
        return;
      }
      const result = await buyBuild(planCart(car, build, inCart), (part) => addItem(part.productId, 1, null));
      // After a dropped connection the phone's copy of the cart may be behind the server's.
      if (result.stopped) await refreshCart();
      const text = buySummary(result);
      const problems = buyHadProblems(result);
      const refused: Record<string, string> = {};
      for (const sk of result.skipped) refused[sk.part.productId] = skipNote(sk.reason);
      setLastBuy({ build, text, problems, refused });
      setSheetOpen(true);
      toast.show({
        message: text,
        tone: result.stopped ? 'error' : problems ? undefined : 'success',
        icon: !result.stopped && problems ? 'information-circle-outline' : undefined,
      });
    } finally {
      buying.current = false;
      setAdding(false);
    }
  }, [car, build, addItem, refreshCart, toast]);

  const list = products.data?.products ?? [];
  const more = (products.data?.total ?? 0) > list.length;
  const insetTop = (insets.top + HEADER_H) / height;
  const insetBottom = panelH / height;

  return (
    <View style={s.screen}>
      {/* The garage fills the screen; everything else floats over it. */}
      <View style={StyleSheet.absoluteFill}>
        {stage === 'failed' ? (
          <View style={[s.center, { paddingBottom: panelH }]}>
            <EmptyState icon="cube-outline" title="3D view isn't available on this phone" body="You can still pick parts below and add them to your cart." onDark />
          </View>
        ) : (
          // Mounted once the saved build and the panel's size are known, so the
          // car opens already fitted and already framed above the controls.
          loaded && panelH > 0 && (
            <Showroom3D
              car={car.slug}
              modelAsset={model?.asset ?? null}
              focus={zoom.whole ? PAINT : partFocus}
              focusSeq={zoom.n}
              parts={fitted}
              looks={build.looks}
              paint={hex}
              wheels={build.wheels}
              still={reduce}
              insetTop={insetTop}
              insetBottom={insetBottom}
              night={night}
              stock={stockView}
              tour={tour}
              onReady={onReady}
              onError={onFailed}
              onPick={onPick}
              onTourEnd={onTourEnd}
            />
          )
        )}
        {stage === 'loading' && (
          <View style={[s.center, StyleSheet.absoluteFill, { backgroundColor: STAGE_BG, paddingBottom: panelH }]} pointerEvents="none">
            <StripeLoader onDark />
            <Text style={s.loadingText}>Opening the garage…</Text>
          </View>
        )}
      </View>

      <LinearGradient colors={[alpha(colors.void, 0.78), alpha(colors.void, 0)]} style={[s.header, { paddingTop: insets.top, height: insets.top + HEADER_H + 24 }]} pointerEvents="box-none">
        <View style={s.headerRow}>
          <IconButton icon="chevron-back" label="Back" tone="glass" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
          <PressScale
            onPress={() => router.push('/garage?next=showroom')}
            haptic="selection"
            style={{ flex: 1 }}
            accessibilityRole="button"
            accessibilityLabel={`${carTitle}. Change vehicle`}
          >
            <View style={s.overRow}>
              <Stripes width={10} height={3} gap={2} onDark />
              <Text style={s.over}>My garage · Change</Text>
            </View>
            <View style={s.overRow}>
              <Text style={[s.title, { flexShrink: 1 }]} numberOfLines={1} accessibilityRole="header">{carTitle}</Text>
              <Ionicons name="chevron-down" size={16} color={colors.white} />
            </View>
          </PressScale>
          <IconButton icon="cart-outline" label={`Cart, ${cart.totalItems} items`} tone="glass" onPress={() => router.push('/(tabs)/cart')} badge={cart.totalItems} />
        </View>
      </LinearGradient>

      {/* Which version of the car, when it has more than one 3D body; and a note that more cars are coming. */}
      <View style={[s.variantBar, { top: insets.top + HEADER_H + spacing.xs }]} pointerEvents="box-none">
        {car.variants.length > 1 && (
          <View style={s.variants} accessibilityRole="radiogroup">
            {car.variants.map((v) => {
              const on = v.key === variantInfo?.key;
              return (
                <PressScale
                  key={v.key}
                  onPress={() => variant(v.key)}
                  haptic="selection"
                  style={[s.variant, on && s.variantOn]}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`${car.model} ${v.label}, ${v.note}`}
                >
                  <Text style={[s.variantText, on && s.variantTextOn]}>{v.label}</Text>
                </PressScale>
              );
            })}
          </View>
        )}
        <Text style={s.soonNote}>{MORE_MODELS_NOTE}</Text>
      </View>

      {/* Stage tools: zoom (part / whole car), night mode, before/after, and the tour. */}
      {stage === 'ready' && (
        <View style={[s.tools, { top: insets.top + HEADER_H + spacing.md }]} pointerEvents="box-none">
          {partFocus !== PAINT && (
            <StageTool
              icon={zoom.whole ? 'scan-outline' : 'contract-outline'}
              label={zoom.whole ? 'Zoom in' : 'Whole car'}
              on={false}
              a11y={zoom.whole ? `Zoom in on ${current?.label ?? 'the part'}` : 'Zoom out to see the whole car'}
              onPress={() => (zoom.whole ? zoomIn() : setZoom((z) => ({ whole: true, n: z.n + 1 })))}
            />
          )}
          <StageTool icon={night ? 'sunny-outline' : 'moon-outline'} label={night ? 'Day' : 'Night'} on={night} a11y={night ? 'Turn the garage lights back on' : 'Night mode: lights down, headlights on'} onPress={() => setNight((v) => !v)} />
          <StageTool
            icon={stockView ? 'construct-outline' : 'eye-outline'}
            label={stockView ? 'My build' : 'Stock'}
            on={stockView}
            a11y={stockView ? 'Show my build again' : 'Before and after: show the car without my parts'}
            onPress={() => setStockView((v) => !v)}
          />
          <StageTool icon="play-outline" label="Tour" on={!!tour} a11y={tour ? 'Tour running. Tap to start it again' : 'Tour my build: the camera visits each part'} onPress={startTour} />
          <StageTool
            icon={engineMuted ? 'volume-mute-outline' : 'volume-high-outline'}
            label={engineMuted ? 'Sound off' : 'Sound'}
            on={!engineMuted}
            a11y={engineMuted ? 'Turn the engine sound on' : 'Mute the engine sound'}
            onPress={toggleEngineMute}
          />
        </View>
      )}
      {stockView && (
        <View style={[s.badge, { top: insets.top + HEADER_H + spacing.md }]} pointerEvents="none">
          <Text style={s.badgeText}>STOCK · BEFORE</Text>
        </View>
      )}

      <View style={s.panel} onLayout={onPanelLayout} pointerEvents="box-none">
        <LinearGradient colors={[alpha(colors.void, 0), alpha(colors.void, 0.82)]} style={s.fade} pointerEvents="none" />

        {/* A part's versions and finishes: tap to see it on the car, no product needed. */}
        {slot && slot.versions.length > 0 && (
          <PartVersions
            slot={slot}
            current={build.looks[slot.key] ?? null}
            paintHex={hex}
            onPick={(change) => onLook(slot, change)}
            onOff={() => takeOff(slot.key)}
            fallback={defaultLook(car, slot.key)}
          />
        )}

        {/* What can go in this slot. The strip is see-through so the car shows behind it. */}
        <View style={s.options}>
          {wheelStep ? (
            <FlatList
              horizontal
              data={wheelStep.options}
              keyExtractor={(o) => String(o.key)}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={s.rail}
              renderItem={({ item: o }) => {
                const on = build.wheels[wheelStep.field] === o.key && (wheelStep.field === 'design' || customWheels);
                return (
                  <PressScale
                    onPress={() => pickWheel(wheelStep.field, o.key)}
                    haptic="selection"
                    style={[s.version, on && s.cardOn]}
                    accessibilityLabel={`${wheelStep.label}: ${o.label}. ${o.note}`}
                    accessibilityState={{ selected: on }}
                  >
                    {wheelStep.field === 'finish' ? (
                      <View style={[s.swatch, { backgroundColor: FINISH_HEX[String(o.key)] }]} />
                    ) : (
                      <Ionicons name={wheelStep.field === 'tyre' ? 'disc-outline' : o.key === 'stock' ? 'refresh-outline' : 'aperture-outline'} size={22} color={on ? colors.white : colors.onDarkMuted} />
                    )}
                    <Text style={s.versionLabel} numberOfLines={1}>{o.label}</Text>
                    <Text style={s.versionNote} numberOfLines={2}>{o.note}</Text>
                  </PressScale>
                );
              }}
            />
          ) : current?.key === PAINT ? (
            <View style={s.paints}>
              {car.paints.map((p) => {
                const on = build.paint === p.key;
                return (
                  <PressScale key={p.key} onPress={() => paint(p.key)} haptic="selection" style={s.paintItem} accessibilityLabel={`${p.label} paint`} accessibilityState={{ selected: on }}>
                    <View style={[s.paintRing, on && s.paintRingOn]}>
                      <View style={[s.paintFill, { backgroundColor: p.hex }]} />
                    </View>
                    <Text style={[s.paintLabel, on && s.paintLabelOn]}>{p.label}</Text>
                  </PressScale>
                );
              })}
            </View>
          ) : products.isLoading ? (
            <View style={s.optionsCenter}><StripeLoader onDark size="sm" /></View>
          ) : products.error ? (
            <View style={s.optionsCenter}>
              <Text style={s.note}>Couldn&apos;t load these parts.</Text>
              <PremiumButton label="Try again" variant="light" size="sm" onPress={() => products.refetch()} style={{ marginTop: spacing.sm }} />
            </View>
          ) : list.length === 0 ? (
            <View style={s.optionsCenter}>
              <Text style={s.note}>No {slot?.label.toLowerCase()} in the shop for the {car.model} yet — try the versions above, then ask us.</Text>
            </View>
          ) : (
            <FlatList
              horizontal
              data={list}
              keyExtractor={(p) => p.id}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={s.rail}
              ListFooterComponent={
                more ? (
                  <PressScale
                    onPress={() => router.push(`/search?vehicleMake=${encodeURIComponent(car.make)}&vehicleModel=${encodeURIComponent(car.model)}&q=${encodeURIComponent(slot?.label ?? '')}`)}
                    style={[s.card, s.moreCard]}
                    accessibilityLabel={`See all ${slot?.label ?? 'parts'}`}
                  >
                    <Ionicons name="arrow-forward-circle-outline" size={26} color={colors.white} />
                    <Text style={s.note}>See all {products.data?.total}</Text>
                  </PressScale>
                ) : undefined
              }
              renderItem={({ item: p }) => {
                const on = !!slot && build.parts[slot.key]?.productId === p.id;
                const out = p.stock === 'out';
                const variable = p.productType === 'variable';
                return (
                  // The card is a plain box holding two separate buttons (fit, details):
                  // a button inside a button is not allowed and confuses screen readers.
                  <View style={[s.card, on && s.cardOn, out && { opacity: 0.55 }]}>
                    <PressScale
                      disabled={out}
                      onPress={() => {
                        if (!slot) return;
                        if (on) remove(slot.key);
                        else onFit(slot, p);
                      }}
                      haptic="light"
                      accessibilityLabel={out ? `${p.name}, out of stock` : on ? `Remove ${p.name} from the car` : `Fit ${p.name} on the car`}
                      accessibilityState={{ selected: on, disabled: out }}
                    >
                      <Photo uri={p.image} style={s.cardImg} />
                      <View style={[s.cardMark, on && s.cardMarkOn]}>
                        <Ionicons name={on ? 'checkmark' : 'add'} size={14} color={colors.white} />
                      </View>
                      <Text style={s.cardName} numberOfLines={2}>{p.name}</Text>
                    </PressScale>
                    <View style={s.cardFoot}>
                      <Text style={s.cardPrice} numberOfLines={1}>
                        {out ? 'Out of stock' : `${variable && p.priceTo > p.priceFrom ? 'From ' : ''}${inr(variable ? p.priceFrom : p.price)}`}
                      </Text>
                      <PressScale onPress={() => router.push(`/product/${p.slug}`)} hitSlop={10} accessibilityLabel={`${p.name}, open details`}>
                        <Ionicons name="information-circle-outline" size={18} color={colors.onDarkMuted} />
                      </PressScale>
                    </View>
                  </View>
                );
              }}
            />
          )}
        </View>

        <View style={[s.controls, { paddingBottom: insets.bottom + spacing.sm }]}>
          <Text style={s.disclaimer}>
            {wheelStep ? `${wheelSummary(build.wheels)}. Wheel looks are previews — ask us for wheels and tyres that fit.` : `Parts in 3D are samples; the real parts may look different.${model ? ` ${model.credit}.` : ''}`}
          </Text>

          {/* ‹ Roll bar › — step through what can be changed in this group. */}
          <View style={s.stepper}>
            <IconButton icon="chevron-back" label="Previous" tone="plain" color={colors.white} onPress={() => step(-1)} />
            <View style={s.stepMid}>
              <View style={s.stepTitleRow}>
                {(current?.key === PAINT || (current && (current.key in build.parts || current.key in build.looks)) || (wheelStep && customWheels)) && <View style={s.dotOn} />}
                <Text style={s.stepTitle} accessibilityRole="header">{current?.label}</Text>
              </View>
              <View style={s.pips}>
                {choices.map((c, i) => (
                  <View key={c.key} style={[s.pip, i === index && s.pipOn]} />
                ))}
              </View>
            </View>
            <IconButton icon="chevron-forward" label="Next" tone="plain" color={colors.white} onPress={() => step(1)} />
          </View>

          <View style={s.groups} accessibilityRole="tablist">
            {TABS.map((g) => {
              const on = g.key === group;
              const has = g.key === 'wheels' ? customWheels : slotsInGroup(car, g.key).some((x) => x.key in build.parts || x.key in build.looks);
              return (
                <PressScale key={g.key} onPress={() => pickGroup(g.key)} haptic="selection" style={s.groupTab} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={g.label}>
                  {has && <View style={s.dotOn} />}
                  <Text style={[s.groupText, on && s.groupTextOn]}>{g.label}</Text>
                </PressScale>
              );
            })}
          </View>

          <View style={s.actions}>
            <PressScale onPress={() => setSheetOpen(true)} style={s.buildBtn} accessibilityLabel={`My build, ${fitted.length} ${fitted.length === 1 ? 'part' : 'parts'} on the car. Open the list.`}>
              <Text style={s.buildBtnText}>My build · {fitted.length}</Text>
            </PressScale>
            <PremiumButton
              label={width < 350 ? "Buy build" : "Buy this build"}
              icon="bag-check-outline"
              variant="green"
              loading={adding}
              disabled={count === 0}
              onPress={buyThisBuild}
              style={{ flex: 1.3 }}
              accessibilityLabel={count === 0 ? 'Buy this build. Fit a part from the shop first.' : `Buy this build, ${count} ${count === 1 ? 'part' : 'parts'}`}
            />
          </View>
        </View>
      </View>

      <Sheet
        visible={sheetOpen}
        onClose={() => setSheetOpen(false)}
        title={`My ${carTitle.replace(`${car.make} `, '')} build`}
        footer={
          count > 0 ? (
            <View>
              {bought && (
                <View style={[s.result, bought.problems && s.resultWarn]} accessibilityLiveRegion="polite" accessibilityRole="summary">
                  <Ionicons name={bought.problems ? 'information-circle' : 'checkmark-circle'} size={18} color={bought.problems ? colors.ink : colors.green} />
                  <Text style={s.resultText}>{bought.text}</Text>
                </View>
              )}
              <Text style={s.looksNote}>{looksNote(fitted.length - count)}</Text>
              {toBuy.length > 0 ? (
                <PremiumButton label={`Buy this build · ${toBuy.length} ${toBuy.length === 1 ? 'part' : 'parts'}`} icon="bag-check-outline" variant="green" loading={adding} onPress={buyThisBuild} full />
              ) : (
                // The only money on this screen: the cart subtotal exactly as the server returned it.
                <PremiumButton
                  label={cart.totalItems > 0 ? `Go to cart · ${inr(cart.totalPrice)}` : 'Go to cart'}
                  icon="cart-outline"
                  variant="green"
                  onPress={() => {
                    setSheetOpen(false);
                    router.push('/(tabs)/cart');
                  }}
                  full
                />
              )}
            </View>
          ) : undefined
        }
      >
        {customWheels && (
          <View style={[s.row, { marginHorizontal: spacing.lg }]}>
            <View style={[s.rowImg, s.wheelIcon]}>
              <Ionicons name="aperture-outline" size={28} color={colors.green} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.rowSlot}>Wheels &amp; tyres</Text>
              <Text style={s.rowName} numberOfLines={2}>{wheelSummary(build.wheels)}</Text>
              <Text style={s.rowNote}>A look, not in the cart — our specialists will match real wheels and tyres to it.</Text>
            </View>
            <IconButton icon="close" label="Back to stock wheels" tone="plain" size={36} onPress={() => pickWheel('design', 'stock')} />
          </View>
        )}
        {fitted.length === 0 ? (
          <EmptyState icon="construct-outline" title="Nothing fitted yet" body="Tap any part to fit it on the car and start your build." />
        ) : (
          <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.md }}>
            {fitted.map((key) => {
              const part = build.parts[key];
              const sl = findSlot(car, key);
              const lk = build.looks[key];
              const lookName = [sl?.versions.find((v) => v.key === lk?.version)?.label, PART_FINISHES.find((f) => f.key === lk?.finish)?.label].filter(Boolean).join(' · ');
              if (!part) {
                return (
                  <View key={key} style={s.row}>
                    <View style={[s.rowImg, s.wheelIcon]}>
                      <Ionicons name={(sl?.icon ?? 'construct-outline') as ComponentProps<typeof Ionicons>['name']} size={24} color={colors.green} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.rowSlot}>{sl?.label}</Text>
                      <Text style={s.rowName} numberOfLines={2}>{lookName || 'Fitted'}</Text>
                      <PressScale
                        onPress={() => {
                          setSheetOpen(false);
                          if (sl) {
                            setGroup(sl.group);
                            setChoice(sl.key);
                          }
                        }}
                        accessibilityLabel={`Pick a product for the ${sl?.label ?? 'part'}`}
                      >
                        <Text style={s.rowLink}>Look only — pick a product ›</Text>
                      </PressScale>
                    </View>
                    <IconButton icon="close" label={`Take the ${sl?.label ?? 'part'} off`} tone="plain" size={36} onPress={() => takeOff(key)} />
                  </View>
                );
              }
              const inCart = plan.alreadyInCart.includes(part);
              const needs = plan.needOption.includes(part);
              return (
                <View key={key} style={s.row}>
                  <Photo uri={part.image} style={s.rowImg} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowSlot}>{sl?.label}{lookName ? ` · ${lookName}` : ''}</Text>
                    <Text style={s.rowName} numberOfLines={2}>{part.name}</Text>
                    {inCart ? (
                      <Text style={s.rowNote}>Already in your cart</Text>
                    ) : bought?.refused[part.productId] ? (
                      <Text style={[s.rowNote, s.rowNoteWarn]}>{bought.refused[part.productId]}</Text>
                    ) : needs ? (
                      <PressScale
                        onPress={() => {
                          setSheetOpen(false);
                          router.push(`/product/${part.slug}`);
                        }}
                        accessibilityLabel={`Choose an option for ${part.name}`}
                      >
                        <Text style={s.rowLink}>Choose an option to buy ›</Text>
                      </PressScale>
                    ) : null}
                  </View>
                  <IconButton icon="close" label={`Take the ${sl?.label ?? 'part'} off`} tone="plain" size={36} onPress={() => takeOff(key)} />
                </View>
              );
            })}
            <Text style={s.sheetNote}>Prices and your total are shown in the cart.</Text>
            <PressScale onPress={clear} style={s.clear} accessibilityLabel="Remove all parts from the build">
              <Text style={s.clearText}>Remove all parts</Text>
            </PressScale>
          </View>
        )}
      </Sheet>
    </View>
  );
}

/**
 * A part's versions (shapes) and finishes as chips over the product strip.
 * Tapping the fitted version again takes the part off.
 */
function PartVersions({ slot, current, paintHex: bodyHex, onPick, onOff, fallback }: {
  slot: Slot;
  current: PartLook | null;
  paintHex: string;
  onPick: (change: Partial<PartLook>) => void;
  onOff: () => void;
  fallback: PartLook;
}) {
  const shown = current ?? fallback;
  return (
    <View style={s.versionsRow}>
      <FlatList
        horizontal
        data={slot.versions}
        keyExtractor={(v) => v.key}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={s.chips}
        renderItem={({ item: v }) => {
          const on = !!current && current.version === v.key;
          return (
            <PressScale
              onPress={() => (on ? onOff() : onPick({ version: v.key }))}
              haptic="selection"
              style={[s.chip, on && s.chipOn]}
              accessibilityState={{ selected: on }}
              accessibilityLabel={on ? `${slot.label}: ${v.label}, fitted. Tap to take it off` : `${slot.label}: try the ${v.label}`}
            >
              <Text style={[s.chipText, on && s.chipTextOn]}>{v.label}</Text>
            </PressScale>
          );
        }}
        ListFooterComponent={
          slot.finishes.length > 0 ? (
            <View style={s.finishes}>
              {slot.finishes.map((key) => {
                const fin = PART_FINISHES.find((f) => f.key === key);
                const on = !!current && current.finish === key;
                return (
                  <PressScale
                    key={key}
                    onPress={() => onPick({ version: shown.version, finish: key })}
                    haptic="selection"
                    style={[s.finishRing, on && s.finishRingOn]}
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={`${slot.label} finish: ${fin?.label ?? key}`}
                  >
                    <View style={[s.finishDot, { backgroundColor: fin?.hex ?? bodyHex }]} />
                  </PressScale>
                );
              })}
            </View>
          ) : undefined
        }
      />
    </View>
  );
}

/** A round glass button on the stage with a small caption under it. */
function StageTool({ icon, label, on, a11y, onPress }: { icon: ComponentProps<typeof Ionicons>['name']; label: string; on: boolean; a11y: string; onPress: () => void }) {
  return (
    <PressScale onPress={onPress} haptic="selection" style={s.tool} accessibilityRole="button" accessibilityLabel={a11y} accessibilityState={{ selected: on }}>
      <View style={[s.toolCircle, on && s.toolCircleOn]}>
        <Ionicons name={icon} size={20} color={colors.white} />
      </View>
      <Text style={[s.toolText, on && s.toolTextOn]}>{label}</Text>
    </PressScale>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: STAGE_BG },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  loadingText: { fontFamily: font.medium, fontSize: fs(12), color: colors.onDarkMuted, marginTop: spacing.sm },

  header: { position: 'absolute', top: 0, left: 0, right: 0 },
  headerRow: { height: HEADER_H, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md },
  overRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  over: { fontFamily: font.bold, fontSize: fs(11), letterSpacing: 1.6, textTransform: 'uppercase', color: colors.onDarkMuted },
  title: { fontFamily: font.heading, fontSize: fs(20), lineHeight: fs(26), color: colors.white },

  panel: { position: 'absolute', left: 0, right: 0, bottom: 0 },

  tools: { position: 'absolute', right: spacing.md, gap: spacing.md, alignItems: 'center' },
  tool: { alignItems: 'center', gap: 4 },
  toolCircle: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: colors.glassDark, alignItems: 'center', justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.onDarkFaint,
  },
  toolCircleOn: { backgroundColor: alpha(colors.greenDeep, 0.9), borderColor: colors.greenOnDark },
  toolText: { fontFamily: font.medium, fontSize: fs(10.5), letterSpacing: 0.4, color: alpha(colors.white, 0.75) },
  toolTextOn: { fontFamily: font.bold, color: colors.white },
  badge: {
    position: 'absolute', alignSelf: 'center', paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.pill,
    backgroundColor: alpha(colors.void, 0.7), borderWidth: StyleSheet.hairlineWidth, borderColor: colors.onDarkFaint,
  },
  badgeText: { fontFamily: font.bold, fontSize: fs(11), letterSpacing: 1.6, color: colors.white },
  fade: { position: 'absolute', left: 0, right: 0, top: 0, height: 150 },

  options: { height: 150, justifyContent: 'flex-end' },
  optionsCenter: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl },
  note: { fontFamily: font.medium, fontSize: fs(12.5), color: colors.onDarkMuted, textAlign: 'center' },
  rail: { paddingHorizontal: spacing.lg, gap: spacing.sm, alignItems: 'flex-end' },
  card: {
    width: CARD_W, borderRadius: radius.lg, padding: spacing.sm, backgroundColor: alpha(colors.carbon, 0.78),
    borderWidth: 1, borderColor: colors.onDarkFaint,
  },
  cardOn: { borderColor: colors.greenOnDark, borderWidth: 1.5, backgroundColor: alpha(colors.greenDeep, 0.82) },
  moreCard: { alignItems: 'center', justifyContent: 'center', gap: spacing.sm, height: 138 },
  cardImg: { width: '100%', height: 62, borderRadius: radius.md, backgroundColor: colors.white },
  cardMark: {
    position: 'absolute', top: -4, right: -4, width: 22, height: 22, borderRadius: 11,
    backgroundColor: alpha(colors.ink, 0.7), alignItems: 'center', justifyContent: 'center',
  },
  cardMarkOn: { backgroundColor: colors.greenMid },
  cardName: { fontFamily: font.medium, fontSize: fs(11.5), lineHeight: fs(15), color: colors.white, marginTop: 6, minHeight: 30 },
  cardFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4, marginTop: 2 },
  cardPrice: { flex: 1, fontFamily: font.bold, fontSize: fs(12.5), color: colors.white },

  versionsRow: { paddingBottom: spacing.xs },
  chips: { paddingHorizontal: spacing.lg, gap: spacing.xs, alignItems: 'center' },
  chip: {
    height: 32, paddingHorizontal: spacing.md, borderRadius: radius.pill, justifyContent: 'center',
    backgroundColor: alpha(colors.carbon, 0.78), borderWidth: 1, borderColor: colors.onDarkFaint,
  },
  chipOn: { backgroundColor: alpha(colors.greenDeep, 0.9), borderColor: colors.greenOnDark },
  chipText: { fontFamily: font.medium, fontSize: fs(12.5), color: alpha(colors.white, 0.8) },
  chipTextOn: { fontFamily: font.bold, color: colors.white },
  finishes: { flexDirection: 'row', gap: 6, marginLeft: spacing.sm, paddingLeft: spacing.sm, borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: colors.onDarkFaint },
  finishRing: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  finishRingOn: { borderColor: colors.white },
  finishDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 1, borderColor: colors.onDarkFaint },
  variantBar: { position: 'absolute', left: spacing.md, gap: 6, alignItems: 'flex-start' },
  variants: { flexDirection: 'row', padding: 3, borderRadius: radius.pill, backgroundColor: colors.glassDark, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.onDarkFaint },
  variant: { paddingHorizontal: spacing.md, height: 28, borderRadius: radius.pill, justifyContent: 'center' },
  variantOn: { backgroundColor: colors.white },
  variantText: { fontFamily: font.semibold, fontSize: fs(12.5), color: alpha(colors.white, 0.8) },
  variantTextOn: { color: colors.ink },
  soonNote: {
    fontFamily: font.medium, fontSize: fs(11), color: colors.white, paddingHorizontal: spacing.sm, paddingVertical: 3,
    borderRadius: radius.pill, backgroundColor: alpha(colors.void, 0.55), overflow: 'hidden',
  },
  version: {
    width: 108, borderRadius: radius.lg, padding: spacing.sm, backgroundColor: alpha(colors.carbon, 0.78),
    borderWidth: 1, borderColor: colors.onDarkFaint, gap: 3,
  },
  versionLabel: { fontFamily: font.bold, fontSize: fs(12.5), color: colors.white, marginTop: 2 },
  versionNote: { fontFamily: font.regular, fontSize: fs(10.5), lineHeight: fs(13), color: colors.onDarkMuted, minHeight: 26 },
  swatch: { width: 22, height: 22, borderRadius: 11, borderWidth: 1, borderColor: colors.onDarkFaint },
  wheelIcon: { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.greenFaint },

  paints: { flexDirection: 'row', justifyContent: 'center', alignItems: 'flex-end', gap: spacing.md, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  paintItem: { alignItems: 'center', gap: 6 },
  paintRing: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: 'transparent' },
  paintRingOn: { borderColor: colors.white },
  paintFill: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.onDarkFaint },
  paintLabel: { fontFamily: font.medium, fontSize: fs(11.5), color: colors.onDarkMuted },
  paintLabelOn: { fontFamily: font.bold, color: colors.white },

  controls: { backgroundColor: alpha(colors.void, 0.82), paddingTop: spacing.sm },
  disclaimer: { fontFamily: font.regular, fontSize: fs(10.5), color: alpha(colors.white, 0.55), textAlign: 'center', paddingHorizontal: spacing.lg },
  stepper: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.sm, marginTop: 2 },
  stepMid: { flex: 1, alignItems: 'center', gap: 6 },
  stepTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  stepTitle: { fontFamily: font.semibold, fontSize: fs(15), color: colors.white },
  pips: { flexDirection: 'row', gap: 5 },
  pip: { width: 14, height: 2, borderRadius: 1, backgroundColor: colors.onDarkFaint },
  pipOn: { backgroundColor: colors.greenOnDark },
  dotOn: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.greenOnDark },

  groups: {
    flexDirection: 'row', marginTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.onDarkFaint,
  },
  groupTab: { flex: 1, height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  groupText: { fontFamily: font.medium, fontSize: fs(12), letterSpacing: 1, textTransform: 'uppercase', color: alpha(colors.white, 0.55) },
  groupTextOn: { fontFamily: font.bold, fontSize: fs(14), color: colors.white },

  actions: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  buildBtn: { flex: 1, height: 50, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  buildBtnText: { fontFamily: font.bold, fontSize: fs(14), color: colors.white },

  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  rowImg: { width: 56, height: 56, borderRadius: radius.md, backgroundColor: colors.well },
  rowSlot: { ...type.tiny, color: colors.green },
  rowName: { fontFamily: font.medium, fontSize: fs(13.5), lineHeight: fs(18), color: colors.ink },
  rowNote: { ...type.tiny, marginTop: 2 },
  rowNoteWarn: { color: colors.red, fontFamily: font.semibold },
  rowLink: { fontFamily: font.bold, fontSize: fs(12.5), color: colors.green, marginTop: 4 },
  sheetNote: { ...type.small, marginTop: spacing.lg, textAlign: 'center' },
  result: {
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md, marginBottom: spacing.sm,
    borderRadius: radius.md, backgroundColor: colors.greenSoft,
  },
  resultWarn: { backgroundColor: colors.goldSoft },
  resultText: { ...type.small, flex: 1, color: colors.ink, fontFamily: font.semibold },
  looksNote: { ...type.tiny, textAlign: 'center', marginBottom: spacing.sm },
  clear: { alignSelf: 'center', padding: spacing.md },
  clearText: { fontFamily: font.medium, fontSize: fs(13), color: colors.muted, textDecorationLine: 'underline' },
});
