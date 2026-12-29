/**
 * One brand's products, with the brand's own header — logo and description from
 * GET /products/brands/:name/details — like the website's brand page.
 *
 * The grid, filters and paging are the shared ProductListing, pinned to the brand.
 * If the details cannot be read the page still works: the name stays as the title
 * and the header is simply plainer.
 */
import { StyleSheet, View } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
import { Image } from 'expo-image';
import { useQuery } from '@tanstack/react-query';
import { fetchBrandDetails } from '../../src/api/productExtras';
import ProductListing from '../../src/components/ProductListing';
import AboutText from '../../src/product/AboutText';
import { htmlToText } from '../../src/product/htmlText';
import { colors, radius, spacing } from '../../src/theme';

export default function BrandScreen() {
  const { name: raw } = useLocalSearchParams<{ name: string }>();
  const name = String(raw ?? '');
  const details = useQuery({
    queryKey: ['brand', name, 'details'],
    queryFn: ({ signal }) => fetchBrandDetails(name, signal),
    enabled: !!name,
    staleTime: 10 * 60_000,
    retry: 1,
  });
  const brand = details.data;
  const about = brand?.description ? htmlToText(brand.description) : '';

  const header = brand?.logo || about ? (
    <View style={s.head}>
      {!!brand?.logo && (
        <View style={s.logoWrap}>
          <Image source={{ uri: brand.logo }} style={s.logo} contentFit="contain" accessibilityLabel={`${brand.name} logo`} />
        </View>
      )}
      {!!about && <AboutText text={about} />}
    </View>
  ) : null;

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <ProductListing hero overline="Brand" title={brand?.name || name} topSlot={header} brandName={name} />
    </>
  );
}

const s = StyleSheet.create({
  head: { paddingHorizontal: spacing.lg, paddingTop: spacing.lg, gap: spacing.md },
  logoWrap: {
    alignSelf: 'flex-start', width: 132, height: 72, borderRadius: radius.lg, backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, padding: spacing.sm,
  },
  logo: { width: '100%', height: '100%' },
});
