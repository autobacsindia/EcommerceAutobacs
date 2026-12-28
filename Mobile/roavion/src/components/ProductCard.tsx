/**
 * The product card used by every list in the app. One component, two shapes,
 * so a price or a discount can never look different in two places.
 *
 * Website tile look (store.css `.st-tile`, 2026-11-22): white card, square
 * photo contained on the grey well, green "#1 Best seller" badge on the
 * photo, a deal line (red "N% off" chip + "Deal"), two-line name, stars with
 * the review count, price with struck M.R.P., and a round green quick-add.
 * The whole card springs on press.
 *
 * Everything shown is a value the server sent. The card never computes a
 * discount or a total of its own.
 */
import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { alpha, colors, elevation, font, radius, spacing, fs } from '../theme';
import type { Product } from '../api/catalogue';
import { useApp } from '../store';
import { Photo } from './ui';
import FitBadge from './FitBadge';
import { Badge, PressScale, Price, Rating, StripeLoader, haptic, usePressScale } from '../ui';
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
  const quickAdd = async () => {
    haptic.light();
    setAdding(true);
    try {
      await addItem(product.id, 1);
      haptic.success();
    } catch {
      open();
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
          <Photo uri={product.image} style={[s.tileImage, { height: width - 12 }]} />
          {rank ? <Badge text={`#${rank} Best seller`} tone="solidGreen" style={s.badge} /> : null}
          {zeroDelivery && !soldOut ? <Badge text="₹0 Delivery" tone="solidRed" icon="car-outline" style={s.zeroBadge} /> : null}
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

      <View style={s.tileFoot}>
        <Price price={product.price} mrp={onSale ? product.mrp : null} hideOff size="sm" style={s.tilePrices} />
        {!soldOut && !backorder && (
          <PressScale
            onPress={quickAdd}
            disabled={adding}
            hitSlop={8}
            scaleTo={0.9}
            style={s.add}
            accessibilityLabel={`Add ${product.name} to cart`}
          >
            {adding ? <StripeLoader size="sm" onDark /> : <Ionicons name="add" size={18} color={colors.white} />}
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
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
    overflow: 'hidden',
    ...elevation.e1,
  },
  // The website's `.st-tile-media`: grey well, photo contained.
  well: { backgroundColor: colors.well, margin: 6, marginBottom: 0, borderRadius: radius.md, overflow: 'hidden' },
  tileImage: { width: '100%' },
  tileBody: { paddingHorizontal: spacing.sm + 2, paddingTop: spacing.sm + 2, gap: 4, minHeight: spacing.sm + 2 + DEAL_LINE_H + 4 + NAME_LINE * 2 },
  tileFoot: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingHorizontal: spacing.sm + 2,
    paddingTop: spacing.xs,
    paddingBottom: spacing.sm + 2,
  },
  tilePrices: { flex: 1, minWidth: 0 },

  badge: { position: 'absolute', top: 6, left: 6, paddingHorizontal: 6, paddingVertical: 2 },
  // Bottom-left: the top corner is the rank badge's, and on a narrow card the two collided.
  zeroBadge: { position: 'absolute', bottom: 6, left: 6, paddingHorizontal: 6, paddingVertical: 2 },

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
    width: 32,
    height: 32,
    borderRadius: radius.pill,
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
