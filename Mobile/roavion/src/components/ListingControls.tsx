/**
 * Sort and filter controls for any product listing.
 *
 * ── Facet-driven, not invented ──────────────────────────────────────────────
 * An earlier version offered four hard-coded price bands ("Under ₹5,000", …)
 * and nothing else, because I believed the API could not say which brands a
 * department held. It can: `/products/facets` takes the same parameters as
 * `/products` and returns the brands, vehicle makes, ratings, stock and real
 * price span OF THAT RESULT SET, each with a count.
 *
 * That difference matters to the customer, not just to the code. Every option
 * shown here exists in what they are looking at, carries its true count, and
 * disappears when it would return nothing — so no filter can lead to an empty
 * grid, and "Bushranger 14" means fourteen.
 *
 * ── Presentation (2026-11-22) ────────────────────────────────────────────────
 * Sort and filter open as bottom sheets (the shared `Sheet`) instead of
 * panels pushed into the list, so the grid never jumps under the customer.
 *
 * ── Why everything is multi-select except price ─────────────────────────────
 * Brands and ratings are unions: a customer comparing Ironman and Bushranger
 * wants both, and single-select would make them look twice. Price is a single
 * range because two disjoint price windows is not a thing anyone shops for.
 */
import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Facets } from '../api/catalogue';
import { elevation, colors, font, inr, radius, spacing, fs } from '../theme';
import { PremiumButton, PressScale, Sheet, StripeLoader } from '../ui';
import { Pressable, Text } from '../ui/selectable';
import {
  SORTS, activeFilterCount, hubIsOn, pickMake, pickModel, toggle, toggleChild, toggleHub, toggleMyCar,
  type CategoryOption, type Filters,
} from './listingRules';

export { EMPTY_FILTERS, activeFilterCount, toggleMyCar, type Filters } from './listingRules';

export function ListingToolbar({
  total,
  filters,
  onToggleSort,
  onToggleFilter,
}: {
  total: number;
  filters: Filters;
  onToggleSort: () => void;
  onToggleFilter: () => void;
}) {
  const count = activeFilterCount(filters);
  const sortLabel = SORTS.find((x) => x.key === filters.sort)?.label;
  return (
    <View style={s.toolbar}>
      <Text style={s.count}>
        <Text style={s.countNum}>{total}</Text> {total === 1 ? 'Product' : 'Products'}
      </Text>
      <View style={s.rule} />
      <View style={s.toolbarBtns}>
        <PressScale onPress={onToggleSort} haptic="selection" style={[s.pill, !!filters.sort && s.pillOn]} accessibilityLabel={`Sort: ${sortLabel ?? 'Relevance'}`}>
          <Ionicons name="swap-vertical" size={15} color={colors.green} />
          <Text style={[s.pillText, !!filters.sort && s.pillTextOn]} numberOfLines={1}>{filters.sort ? sortLabel : 'Sort'}</Text>
        </PressScale>
        <PressScale onPress={onToggleFilter} haptic="selection" style={[s.pill, count > 0 && s.pillOn]} accessibilityLabel={count ? `Filter, ${count} on` : 'Filter'}>
          <Ionicons name="options-outline" size={15} color={colors.green} />
          <Text style={[s.pillText, count > 0 && s.pillTextOn]}>Filter</Text>
          {count > 0 && (
            <View style={s.badge}>
              <Text style={s.badgeText}>{count}</Text>
            </View>
          )}
        </PressScale>
      </View>
    </View>
  );
}

export function SortSheet({
  visible,
  sort,
  onPick,
  onClose,
}: {
  visible: boolean;
  sort: string;
  onPick: (key: string) => void;
  onClose: () => void;
}) {
  return (
    <Sheet visible={visible} onClose={onClose} title="Sort by">
      {SORTS.map((o) => {
        const on = sort === o.key;
        return (
          <PressScale
            key={o.key || 'relevance'}
            onPress={() => onPick(o.key)}
            haptic="selection"
            style={[s.option, on && s.optionRowOn]}
            accessibilityState={{ selected: on }}
          >
            <Text style={[s.optionText, on && s.optionOn]}>{o.label}</Text>
            <View style={[s.radio, on && s.radioOn]}>{on && <View style={s.radioDot} />}</View>
          </PressScale>
        );
      })}
    </Sheet>
  );
}

/** One tappable option with its count, used for brands and ratings alike. */
function Choice({ label, count, on, onPress }: { label: string; count: number; on: boolean; onPress: () => void }) {
  return (
    <PressScale
      onPress={onPress}
      haptic="selection"
      style={[s.choice, on && s.choiceOn]}
      accessibilityState={{ selected: on }}
      accessibilityLabel={`${label}, ${count} products`}
    >
      {on && <Ionicons name="checkmark" size={14} color={colors.white} />}
      <Text style={[s.choiceText, on && s.choiceTextOn]} numberOfLines={1}>{label}</Text>
      <Text style={[s.choiceCount, on && s.choiceCountOn]}>{count}</Text>
    </PressScale>
  );
}

/** How many options show before "More". The picked ones always show. */
const FIRST_OPTIONS = 12;

/** A titled set of options; a long one starts short and opens with "More". */
function ChoiceGroup<T>({
  title, options, keyOf, label, isOn, onPick, more,
}: {
  title: string;
  options: (T & { count: number })[];
  keyOf: (o: T) => string;
  label: (o: T) => string;
  isOn: (o: T) => boolean;
  onPick: (o: T) => void;
  /** Plural for the "More" button: "makes". */
  more: string;
}) {
  const [open, setOpen] = useState(false);
  if (!options.length) return null;
  const shown = open ? options : options.filter((o, i) => i < FIRST_OPTIONS || isOn(o));
  const hidden = options.length - shown.length;
  return (
    <>
      <Text style={s.group}>{title}</Text>
      <View style={s.choices}>
        {shown.map((o) => <Choice key={keyOf(o)} label={label(o)} count={o.count} on={isOn(o)} onPress={() => onPick(o)} />)}
      </View>
      {(open ? options.length > FIRST_OPTIONS : hidden > 0) && (
        <Pressable onPress={() => setOpen((v) => !v)} hitSlop={8} style={s.more} accessibilityRole="button">
          <Text style={s.moreText}>{open ? 'Show less' : `More ${more} (${hidden})`}</Text>
        </Pressable>
      )}
    </>
  );
}

function Toggle({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <PressScale onPress={onPress} haptic="selection" scaleTo={0.99} style={s.toggleRow} accessibilityRole="switch" accessibilityState={{ checked: on }}>
      <Text style={[s.optionText, on && s.optionOn]} numberOfLines={1}>{label}</Text>
      <View style={[s.switch, on && s.switchOn]}>
        <View style={[s.knob, on && s.knobOn]} />
      </View>
    </PressScale>
  );
}

export function FilterSheet({
  visible,
  filters,
  facets,
  carLabel,
  scopeCategoryId,
  hideVehicle = false,
  onChange,
  onClear,
  onClose,
}: {
  visible: boolean;
  filters: Filters;
  /** Null while the first facet request is in flight. */
  facets: Facets | null;
  carLabel?: string | null;
  /** On a department page: that department, so only its sub-departments are offered. */
  scopeCategoryId?: string;
  /** The page is already one car's parts. */
  hideVehicle?: boolean;
  onChange: (next: Filters) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  /** Empty string clears the bound rather than filtering on NaN. */
  const setBound = (which: 'minPrice' | 'maxPrice', text: string) => {
    const digits = text.replace(/[^0-9]/g, '');
    onChange({ ...filters, [which]: digits ? Number(digits) : undefined });
  };

  const inStockFacet = facets?.availability.find((a) => a.value === 'in');
  const count = activeFilterCount(filters);
  const cats = facets?.categories ?? [];
  const childrenOf = (id: string) => cats.filter((c) => c.parentId === id && (c.count > 0 || filters.categories.includes(c.id)));
  const hubs = cats.filter((c) => !c.parentId && (c.count > 0 || hubIsOn(filters.categories, c.id, cats)));
  const models = filters.vehicleMake
    ? (facets?.vehicleModels ?? []).filter((m) => m.make.toLowerCase() === filters.vehicleMake.toLowerCase())
    : [];
  const setCats = (categories: string[]) => onChange({ ...filters, categories });

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Filters"
      footer={
        <View style={s.actions}>
          <PressScale onPress={onClear} haptic="selection" disabled={!count} style={s.clear}>
            <Text style={[s.clearText, !count && { color: colors.chrome }]}>Clear all</Text>
          </PressScale>
          <PremiumButton
            label={facets ? `Show ${facets.total} ${facets.total === 1 ? 'result' : 'results'}` : 'Show results'}
            onPress={onClose}
            style={{ flex: 1 }}
            full
          />
        </View>
      }
    >
      {!facets && (
        <View style={s.loading}>
          <StripeLoader label="Loading filters" />
        </View>
      )}

      {/* Fitment first: it is the app's whole premise, and it cuts the list hardest. */}
      {carLabel && (
        <>
          <Text style={s.group}>Fitment</Text>
          <Toggle
            label={`Only parts that fit my ${carLabel}`}
            on={filters.fitsMyCar}
            onPress={() => onChange(toggleMyCar(filters))}
          />
        </>
      )}

      {!hideVehicle && (
        <>
          <ChoiceGroup
            title="Vehicle make"
            more="makes"
            options={facets?.vehicleMakes ?? []}
            keyOf={(m) => m.value}
            label={(m) => m.value}
            isOn={(m) => filters.vehicleMake === m.value}
            onPick={(m) => onChange(pickMake(filters, m.value))}
          />
          <ChoiceGroup
            title={`${filters.vehicleMake} model`}
            more="models"
            options={models}
            keyOf={(m) => m.value}
            label={(m) => m.value}
            isOn={(m) => filters.vehicleModel === m.value}
            onPick={(m) => onChange(pickModel(filters, m.value))}
          />
        </>
      )}

      {scopeCategoryId ? (
        <ChoiceGroup<CategoryOption>
          title="Refine"
          more="categories"
          options={childrenOf(scopeCategoryId)}
          keyOf={(c) => c.id}
          label={(c) => c.label}
          isOn={(c) => filters.categories.includes(c.id)}
          onPick={(c) => setCats(toggle(filters.categories, c.id))}
        />
      ) : (
        <>
          <ChoiceGroup<CategoryOption>
            title="Category"
            more="categories"
            options={hubs}
            keyOf={(c) => c.id}
            label={(c) => c.label}
            isOn={(c) => hubIsOn(filters.categories, c.id, cats)}
            onPick={(c) => setCats(toggleHub(filters.categories, c.id, cats))}
          />
          {hubs.filter((h) => hubIsOn(filters.categories, h.id, cats)).map((h) => (
            <ChoiceGroup<CategoryOption>
              key={h.id}
              title={`In ${h.label}`}
              more="categories"
              options={childrenOf(h.id)}
              keyOf={(c) => c.id}
              label={(c) => c.label}
              isOn={(c) => filters.categories.includes(c.id)}
              onPick={(c) => setCats(toggleChild(filters.categories, c, cats))}
            />
          ))}
        </>
      )}

      <ChoiceGroup
        title="Brand"
        more="brands"
        options={facets?.brands ?? []}
        keyOf={(b) => b.value}
        label={(b) => b.value}
        isOn={(b) => filters.brands.includes(b.value)}
        onPick={(b) => onChange({ ...filters, brands: toggle(filters.brands, b.value) })}
      />

      <Text style={s.group}>
        Price{facets?.price ? ` · ${inr(facets.price.min)} – ${inr(facets.price.max)}` : ''}
      </Text>
      <View style={s.range}>
        <View style={s.inputWrap}>
          <Text style={s.rupee}>₹</Text>
          <TextInput
            value={filters.minPrice != null ? String(filters.minPrice) : ''}
            onChangeText={(t) => setBound('minPrice', t)}
            placeholder={facets?.price ? String(facets.price.min) : 'Min'}
            placeholderTextColor={colors.muted}
            keyboardType="number-pad"
            style={s.input}
            accessibilityLabel="Minimum price"
          />
        </View>
        <Text style={s.dash}>to</Text>
        <View style={s.inputWrap}>
          <Text style={s.rupee}>₹</Text>
          <TextInput
            value={filters.maxPrice != null ? String(filters.maxPrice) : ''}
            onChangeText={(t) => setBound('maxPrice', t)}
            placeholder={facets?.price ? String(facets.price.max) : 'Max'}
            placeholderTextColor={colors.muted}
            keyboardType="number-pad"
            style={s.input}
            accessibilityLabel="Maximum price"
          />
        </View>
      </View>

      {!!facets?.ratings.length && (
        <>
          <Text style={s.group}>Customer rating</Text>
          <View style={s.choices}>
            {facets.ratings.map((r) => (
              <Choice
                key={r.value}
                label={`${r.value}★ & up`}
                count={r.count}
                on={filters.ratings.includes(r.value)}
                onPress={() => onChange({ ...filters, ratings: toggle(filters.ratings, r.value) })}
              />
            ))}
          </View>
        </>
      )}

      {!!inStockFacet && (
        <>
          <Text style={s.group}>Availability</Text>
          <Toggle
            label={`In stock only (${inStockFacet.count})`}
            on={filters.inStock}
            onPress={() => onChange({ ...filters, inStock: !filters.inStock })}
          />
        </>
      )}
    </Sheet>
  );
}

const s = StyleSheet.create({
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
    paddingBottom: spacing.md,
  },
  count: { fontFamily: font.medium, fontSize: fs(14), color: colors.ink2 },
  countNum: { fontFamily: font.heading, fontSize: fs(16), color: colors.ink },
  /** The thin line between the count and the buttons. */
  rule: { flex: 1, height: 1, minWidth: 8, backgroundColor: colors.line },
  toolbarBtns: { flexDirection: 'row', gap: spacing.sm, flexShrink: 1 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 40,
    maxWidth: 190,
    ...elevation.e1,
    backgroundColor: colors.card,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md + 2,
    borderWidth: 1,
    borderColor: colors.line,
  },
  pillOn: { borderColor: colors.greenSoft, backgroundColor: colors.greenSoft },
  pillText: { flexShrink: 1, fontFamily: font.medium, fontSize: fs(13), color: colors.ink },
  pillTextOn: { fontFamily: font.bold, color: colors.green },
  badge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: colors.green,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: font.bold, fontSize: fs(10), color: colors.white },

  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  group: {
    fontFamily: font.bold,
    fontSize: fs(11),
    letterSpacing: 1.4,
    color: colors.steel,
    textTransform: 'uppercase',
    paddingTop: spacing.xl,
    paddingBottom: spacing.md,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    minHeight: 52,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
  },
  optionRowOn: { backgroundColor: colors.greenFaint },
  optionText: { flex: 1, fontFamily: font.regular, fontSize: fs(15), color: colors.ink2 },
  optionOn: { fontFamily: font.bold, color: colors.ink },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: colors.chrome, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: colors.green },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.green },

  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, minHeight: 44 },
  switch: { width: 44, height: 26, borderRadius: 13, backgroundColor: colors.line, padding: 3, justifyContent: 'center' },
  switchOn: { backgroundColor: colors.green },
  knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: colors.card },
  knobOn: { alignSelf: 'flex-end' },

  more: { alignSelf: 'flex-start', paddingVertical: spacing.sm, marginTop: spacing.xs },
  moreText: { fontFamily: font.semibold, fontSize: fs(13), color: colors.green },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    height: 38,
    paddingHorizontal: spacing.md + 2,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.card,
  },
  choiceOn: { backgroundColor: colors.greenSoft, borderColor: colors.greenSoft },
  choiceText: { flexShrink: 1, fontFamily: font.medium, fontSize: fs(13.5), color: colors.ink2 },
  choiceTextOn: { fontFamily: font.bold, color: colors.green },
  choiceCount: { fontFamily: font.regular, fontSize: fs(12), color: colors.muted },
  choiceCountOn: { color: colors.greenMid },

  range: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 46,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.page,
  },
  rupee: { fontFamily: font.medium, fontSize: fs(15), color: colors.muted },
  input: { flex: 1, fontFamily: font.medium, fontSize: fs(15), color: colors.ink, padding: 0 },
  dash: { fontFamily: font.regular, fontSize: fs(13), color: colors.muted },

  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  clear: { paddingVertical: spacing.md, paddingHorizontal: spacing.xs },
  clearText: { fontFamily: font.bold, fontSize: fs(14), color: colors.ink, textDecorationLine: 'underline' },
});
