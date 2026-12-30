/**
 * The product card used by every list in the app. One component, two shapes,
 * so a price or a discount can never look different in two places.
 *
 * Website tile look (store.css `.st-tile`, 2026-11-22): white card, square
 * photo contained on the grey well, green "#1 Best seller" badge on the
 * photo, a deal line (red "N% off" chip + "Deal"), two-line name, stars with
 * the review count, price with struck M.R.P.
 *
 * Owner's Accessories mockup (2026-12-29): the photo fills the card's top edge to
 * edge, a white outline heart top right (saves to the account like the product
 * page's), a big dark-green price and a rounded-square green cart button.
 * The whole card springs on press.
 *
 * Everything shown is a value the server sent. The card never computes a
 * discount or a total of its own.
 */
import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { alpha, colors, elevation, font, palette, radius, spacing, fs } from '../theme';
import type { Product } from '../api/catalogue';
import { useApp } from '../store';
import { ApiError } from '../api/client';
import { useFeature } from '../featureFlags';
import { useSaved } from '../product/useSaved';
import { Photo } from './ui';
import FitBadge from './FitBadge';
import { Badge, PressScale, Price, Rating, StripeLoader, haptic, usePressScale, useToast } from '../ui';
import Animated from 'react-native-reanimated';
import { Pressable, Text } from '../ui/selectable';

export const CARD_WIDTH = 172;

function ProductCard({
  product,
  variant = 'tile',
  width = CARD_WIDTH,
  rank,
  zeroDelivery = false,
}: {
  product: Product;
  variant?: 'tile' | 'row';
  /** Tile width. Grids pass `flex: 1` wrappers and leave this alone. */
  width?: number;
  /** 1-based position, shown as a "#1 Best seller" ribbon. */
  rank?: number;
  /**
   * The server sent a ₹0-delivery waiver for this product (the website's red
   * "₹0 Delivery" ribbon). Lists fetch the waivers once and pass this down.
   */
  zeroDelivery?: boolean;
}) {
  const router = useRouter();
  const { addItem } = useApp();
  const { saved, toggle } = useSaved(product.id);
  const hearts = useFeature('saved');
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const press = usePressScale();
  const open = () => router.push(`/product/${product.slug}`);
  const soldOut = product.stock === 'out';
  // Backorder is enquiry-only: the cart refuses it, so no quick-add.
  const backorder = product.stock === 'backorder';
  const onSale = product.discountPercent > 0 && !!product.mrp;

  /*
    Quick add, as on the website's card.

    The listing payload carries no variant field, so the card cannot tell
    whether a product needs an option chosen. Rather than guess — adding the
    wrong variant silently is the one failure a cart must never have — it asks
    the server, and ON ANY REFUSAL opens the product page so the customer
    finishes the choice there. The fast path stays one tap; the ambiguous one
    lands exactly where it can be resolved. The success buzz fires only after
    the server confirmed the add.
  */
  const heart = async () => {
    haptic.selection();
    // The server call follows the tap; a refusal flips it back and says so (useSaved).
    await toggle();
  };

  const quickAdd = async () => {
    haptic.light();
    setAdding(true);
    try {
      await addItem(product.id, 1);
      haptic.success();
    } catch (err) {
      // No answer from the server is not a refusal: opening the page would only show another error.
      if (err instanceof ApiError && err.status === 0) toast.show({ message: err.message, tone: 'error' });
      else open();
    } finally {
      setAdding(false);
    }
  };

  if (variant === 'row') {
    return (
      <PressScale onPress={open} haptic="selection" accessibilityLabel={product.name} style={s.row}>
        <View style={s.rowImageWrap}>
          <Photo uri={product.image} style={s.rowImage} />
        </View>
        <View style={s.rowBody}>
          {!!product.brand && <Text style={s.brand} numberOfLines={1}>{product.brand}</Text>}
          <Text style={s.name} numberOfLines={2}>{product.name}</Text>
          <FitBadge vehicleIds={product.vehicleIds} />
          <Rating rating={product.rating} count={product.reviews} compact />
          <Price price={product.price} mrp={onSale ? product.mrp : null} offPercent={product.discountPercent} size="sm" />
          {soldOut && <Text style={s.soldOut}>Out of stock</Text>}
        </View>
      </PressScale>
    );
  }

  /*
    The root is a View, not a Pressable. The quick-add button has to sit beside
    the card's own tap target, not inside it: a button nested in a button is
    invalid on web and ambiguous on native, where the outer press can swallow
    the inner one. So the tap target wraps the image and the text, the add
    button is its sibling, and the whole card scales from the shared press value.
  */
  return (
    <Animated.View style={[s.tile, { width }, press.style]}>
      <Pressable
        onPress={open}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        accessibilityRole="button"
        accessibilityLabel={product.name}
      >
        <View style={s.well}>
          <Photo uri={product.image} style={[s.tileImage, { height: width }]} />
          <View style={s.tags}>
            {rank ? <Badge text={`#${rank} Best seller`} tone="solidGreen" style={s.tag} /> : null}
            {zeroDelivery && !soldOut ? <Badge text="₹0 Delivery" tone="solidRed" icon="car-outline" style={s.tag} /> : null}
          </View>
          {soldOut && (
            <View style={s.soldOverlay}>
              <Text style={s.soldOverlayText}>Out of stock</Text>
            </View>
          )}
        </View>

        <View style={s.tileBody}>
          {/* Left out when there is nothing to say; tileBody's minHeight keeps prices level. */}
          {(onSale || !!product.brand) && <View style={s.dealLine}>
            {onSale ? (
              <>
                <View style={s.offChip}>
                  <Text style={s.offChipText}>{product.discountPercent}% off</Text>
                </View>
                <Text style={s.dealLabel}>Deal</Text>
              </>
            ) : (
              <Text style={s.brand} numberOfLines={1}>{product.brand}</Text>
            )}
          </View>}
          <Text style={s.name} numberOfLines={2}>{product.name}</Text>
          <FitBadge vehicleIds={product.vehicleIds} />
          <Rating rating={product.rating} count={product.reviews} compact />
        </View>
      </Pressable>

      {hearts ? (
        <PressScale
          onPress={() => void heart()}
          hitSlop={8}
          scaleTo={0.85}
          style={s.heart}
          accessibilityRole="button"
          accessibilityState={{ selected: saved }}
          accessibilityLabel={saved ? `Remove ${product.name} from saved items` : `Save ${product.name}`}
        >
          <Ionicons name={saved ? 'heart' : 'heart-outline'} size={19} color={saved ? colors.red : colors.white} />
        </PressScale>
      ) : null}

      <View style={s.tileFoot}>
        <Price price={product.price} mrp={onSale ? product.mrp : null} hideOff brand size="md" style={s.tilePrices} />
        {!soldOut && !backorder && (
          <PressScale
            onPress={quickAdd}
            disabled={adding}
            hitSlop={8}
            scaleTo={0.9}
            style={s.add}
            accessibilityLabel={`Add ${product.name} to cart`}
          >
            {adding ? <StripeLoader size="sm" onDark /> : <Ionicons name="cart-outline" size={20} color={colors.white} />}
          </PressScale>
        )}
      </View>
    </Animated.View>
  );
}

export default memo(ProductCard);

const DEAL_LINE_H = 18;
const NAME_LINE = fs(18);

const s = StyleSheet.create({
  tile: {
    backgroundColor: colors.card,
    borderRadius: radius.xl - 2,
    // No `overflow: hidden` here: it would cut the soft shadow off on iPhone.
    ...elevation.card,
  },
  well: { backgroundColor: colors.well, borderTopLeftRadius: radius.xl - 2, borderTopRightRadius: radius.xl - 2, overflow: 'hidden' },
  // A dark glass disc keeps the white outline readable on a white product photo.
  heart: {
    position: 'absolute', top: 8, right: 8, width: 34, height: 34, borderRadius: 17,
    alignItems: 'center', justifyContent: 'center', backgroundColor: alpha(palette.void, 0.38),
  },
  tileImage: { width: '100%' },
  tileBody: { paddingHorizontal: spacing.sm + 2, paddingTop: spacing.sm + 2, gap: 4, minHeight: spacing.sm + 2 + DEAL_LINE_H + 4 + NAME_LINE * 2 },
  // Sits at the bottom of the card, and keeps its height without a cart button, so prices line up across a row.
  tileFoot: {
    marginTop: 'auto',
    minHeight: 38 + spacing.xs + spacing.sm + 2,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm + 2,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm + 2,
  },
  tilePrices: { flex: 1, minWidth: 0 },

  // Bottom-left, one above the other: the heart owns the top corner, and on a narrow card they collided.
  tags: { position: 'absolute', bottom: 8, left: 8, gap: 4, alignItems: 'flex-start' },
  tag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },

  dealLine: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: DEAL_LINE_H },
  offChip: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: colors.red },
  offChipText: { fontFamily: font.bold, fontSize: fs(11), color: colors.white },
  dealLabel: { fontFamily: font.bold, fontSize: fs(11.5), color: colors.red },

  soldOverlay: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: alpha(colors.card, 0.72),
  },
  soldOverlayText: { fontFamily: font.bold, fontSize: fs(12), color: colors.red },

  add: {
    width: 38,
    height: 38,
    borderRadius: radius.md,
    backgroundColor: colors.green,
    alignItems: 'center',
    justifyContent: 'center',
  },

  row: {
    flexDirection: 'row',
    gap: spacing.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: spacing.md,
    ...elevation.e1,
  },
  rowImageWrap: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.well },
  rowImage: { width: 92, height: 92 },
  rowBody: { flex: 1, gap: 4, justifyContent: 'center' },

  brand: { fontFamily: font.bold, fontSize: fs(10), letterSpacing: 1.2, textTransform: 'uppercase', color: colors.steel },
  name: { fontFamily: font.medium, fontSize: fs(13.5), lineHeight: NAME_LINE, color: colors.ink, minHeight: NAME_LINE * 2 },
  soldOut: { fontFamily: font.bold, fontSize: fs(11.5), color: colors.red },
});
