/**
 * Scan to check: scan a pack (phone camera, or a USB / Bluetooth scanner gun,
 * which types the code + Enter) and see that product at once: name, size or
 * colour, stock (per godown), price and MRP. A unit's own QR (its serial number)
 * opens that exact unit, to sell, move or take back. An unknown code offers "Add as a new product" with the code filled in.
 */
import { useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Switch, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router } from 'expo-router';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage, type Listing } from '../src/api';
import { canBeBarcode, cleanScan, scannerGun } from '../src/features/barcodes';
import { SERIAL_MAX, stockLines } from '../src/features/godowns';
import { itemsParam } from '../src/features/labels';
import { scanRoot } from '../src/features/listingCache';
import { AVAILABILITY, StatusChip } from '../src/features/status';
import { useGodowns } from '../src/features/StockPickers';
import { UnitCard } from '../src/features/UnitCard';
import { formatPaise } from '../src/lib/money';
import { colors, radius, spacing, themed } from '../src/theme';
import { Banner, Button, Card, ErrorState, Field, haptic, Loading, T, type InputHandle } from '../src/ui';
import { FeatureScreen, useFeature } from '../src/featureFlags';

function ScanContent() {
  const serialsOn = useFeature('serials');
  const [permission, requestPermission] = useCameraPermissions();
  const [code, setCode] = useState('');
  const [typed, setTyped] = useState('');
  const [gun, setGun] = useState(scannerGun.get() || Platform.OS === 'web');
  const input = useRef<InputHandle>(null);
  const lock = useRef(false); // the camera reports the same code many times a second

  const look = (raw: string) => {
    const v = cleanScan(raw);
    if (!v) return;
    setCode(v);
    setTyped('');
    // A scanner gun sends the next code straight away: keep the box ready for it.
    if (gun) setTimeout(() => input.current?.focus(), 0);
  };
  const onScan = (r: BarcodeScanningResult) => {
    if (lock.current || !cleanScan(r.data)) return;
    lock.current = true;
    haptic.light();
    look(r.data);
  };
  const again = () => { lock.current = false; setCode(''); setTyped(''); if (gun) input.current?.focus(); };
  useEffect(() => { if (gun) input.current?.focus(); }, [gun]);

  const found = useQuery({ queryKey: [...scanRoot, code.toLowerCase()], queryFn: () => api.lookupCode(code), enabled: !!code });
  const cameraOk = Platform.OS !== 'web' && permission?.granted && !gun;
  const matches = found.data?.matches ?? [];
  const unit = found.data?.unit ?? null;

  return (
    <KeyboardAwareScrollView bottomOffset={spacing.xl} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
      {Platform.OS !== 'web' ? (
        <View style={styles.gun}>
          <View style={{ flex: 1 }}>
            <T kind="bodyBold">I use a scanner gun</T>
            <T kind="caption">USB or Bluetooth scanner at the counter. Each scan goes into the box below.</T>
          </View>
          <Switch value={gun} onValueChange={(on) => { scannerGun.set(on); setGun(on); }} accessibilityLabel="I use a scanner gun" />
        </View>
      ) : null}

      {!code && cameraOk ? (
        <View style={styles.camera}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'] }}
            onBarcodeScanned={onScan}
          />
          <View style={styles.frame} pointerEvents="none" />
        </View>
      ) : !code && Platform.OS !== 'web' && !gun ? (
        <Card style={{ gap: spacing.sm }}>
          <T kind="body">Allow the camera to scan barcodes.</T>
          {permission?.canAskAgain === false
            ? <T kind="caption">Camera access is off for this app. Turn it on in your phone settings, or type the code below.</T>
            : <Button label="Allow camera" icon="camera-outline" onPress={() => void requestPermission()} />}
        </Card>
      ) : null}

      {!code || gun ? (
        <>
          <Field ref={input} label={gun ? 'Scan now (or type the code and press Enter)' : 'Or type the barcode / SKU'} value={typed} onChangeText={setTyped}
            autoCapitalize="characters" autoCorrect={false} autoFocus={gun} blurOnSubmit={false} showSoftInputOnFocus={!gun || Platform.OS === 'web'}
            returnKeyType="search" onSubmitEditing={() => look(typed)} containerStyle={{ marginBottom: 0 }} />
          {typed ? <Button label="Find" variant="outline" disabled={!cleanScan(typed)} onPress={() => look(typed)} /> : null}
        </>
      ) : null}

      {code ? (
        found.isPending ? <Loading /> : found.isError ? <ErrorState message={errorMessage(found.error)} onRetry={() => void found.refetch()} /> : (
          <>
            <T kind="caption">Code {code}</T>
            {unit ? <UnitCard key={unit.id} unit={unit} /> : null}
            {matches.length ? matches.map((m) => <ProductFacts key={`${m.listing.id}:${m.variantId ?? ''}`} l={m.listing} variantId={m.variantId} />) : unit ? null : (
              <>
                <Banner tone="info" title="Not in your records yet">{canBeBarcode(code) ? 'A new product? Add it now, with the barcode filled in for you.' : 'This code is not on any of your products or units.'}</Banner>
                {canBeBarcode(code) ? <Button label="Add as a new product" icon="add" onPress={() => router.push({ pathname: '/listing/new', params: { barcode: code } })} /> : null}
                {serialsOn && code.length <= SERIAL_MAX ? (
                  <Button label="It is one unit: receive it" icon="download-outline" variant="outline"
                    onPress={() => router.push({ pathname: '/stock-session', params: { mode: 'receive', serial: code } })} />
                ) : null}
              </>
            )}
            {matches.length > 1 ? <T kind="caption">This code is on more than one of your products. Give each its own barcode.</T> : null}
            {!gun ? <Button label="Scan another" icon="scan-outline" variant="ghost" onPress={again} /> : null}
          </>
        )
      ) : null}
    </KeyboardAwareScrollView>
  );
}

/** Everything a counter check needs, read-only. */
function ProductFacts({ l, variantId }: { l: Listing; variantId: string | null }) {
  const labelsOn = useFeature('labels');
  const godowns = useGodowns().data;
  const v = variantId ? l.variants.find((x) => x.id === variantId) : undefined;
  const qty = v ? v.qty : l.stock.qty;
  const tracked = l.stock.tracked;
  const lines = stockLines({ ...l, godownStock: l.godownStock.filter((g) => (g.variantId ?? null) === (variantId ?? null)) }, godowns);
  const cost = v?.costPaise ?? l.costPaise;
  const av = AVAILABILITY[l.availability];
  const low = tracked && l.stock.lowAt > 0 && qty <= l.stock.lowAt;
  return (
    <Card style={{ gap: spacing.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <T kind="h2">{l.title}</T>
          {v ? <T kind="bodyBold" style={{ color: colors.green }}>{v.name}</T> : l.variants.length ? <T kind="caption">{l.variants.length} sizes / colours</T> : null}
          {l.brand || l.partNumber ? <T kind="caption">{[l.brand, l.partNumber].filter(Boolean).join(' · ')}</T> : null}
        </View>
        <StatusChip status={l.status} />
      </View>

      <View style={styles.stock}>
        <T kind="caption">In stock{v ? ` (${v.name})` : ''}</T>
        <T kind="display" style={{ fontSize: 40, color: !tracked ? colors.muted : qty <= 0 ? colors.red : low ? colors.gold : colors.ink }}>{tracked ? qty : '—'}</T>
        {!tracked ? <T kind="caption">Not counted yet</T> : low ? <T kind="caption" style={{ color: colors.gold }}>Running low (warn at {l.stock.lowAt})</T> : null}
        {lines.length > 1 ? lines.map((g) => (
          <View key={g.godownId} style={styles.row}><T style={{ flex: 1 }}>{g.label.split(' · ')[0]}</T><T kind="bodyBold">{g.qty}</T></View>
        )) : null}
        {!v && l.variants.length ? l.variants.map((x) => (
          <View key={x.id} style={styles.row}><T style={{ flex: 1 }}>{x.name}</T><T kind="bodyBold">{x.qty}</T></View>
        )) : null}
      </View>

      <View style={styles.row}><T style={{ flex: 1 }}>Your price</T><T kind="bodyBold">{formatPaise(cost)} + {l.gstPct}% GST</T></View>
      {l.mrpPaise ? <View style={styles.row}><T style={{ flex: 1 }}>MRP</T><T kind="bodyBold">{formatPaise(l.mrpPaise)}</T></View> : null}
      <View style={styles.row}><T style={{ flex: 1 }}>On the website</T><T style={{ color: av.fg }}>{av.label}</T></View>
      {(v?.sku || l.sku) ? <View style={styles.row}><T style={{ flex: 1 }}>SKU</T><T selectable>{v?.sku || l.sku}</T></View> : null}
      {(v?.barcode || l.barcode) ? <View style={styles.row}><T style={{ flex: 1 }}>Barcode</T><T selectable>{v?.barcode || l.barcode}</T></View> : null}
      {l.warrantyMonths ? <View style={styles.row}><T style={{ flex: 1 }}>Warranty</T><T>{l.warrantyMonths} months</T></View> : null}
      {l.fits ? <View style={styles.row}><T style={{ flex: 1 }}>Fits</T><T style={{ flex: 2, textAlign: 'right' }}>{l.fits}</T></View> : null}

      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button small label="Open product" variant="outline" icon="cube-outline" style={{ flex: 1 }}
          onPress={() => router.push({ pathname: '/listing/[id]', params: { id: l.id } })} />
        {labelsOn ? <Button small label="Print label" variant="outline" icon="barcode-outline" style={{ flex: 1 }}
          onPress={() => router.push({ pathname: '/labels', params: { items: itemsParam([{ listingId: l.id, variantId, copies: 1 }]) } })} /> : null}
      </View>
    </Card>
  );
}

const styles = themed(() => ({
  camera: { height: 300, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.darkSurface },
  frame: { position: 'absolute', left: '12%', right: '12%', top: '35%', height: '30%', borderWidth: 2, borderColor: colors.white, borderRadius: radius.md },
  gun: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.card, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: colors.line },
  stock: { backgroundColor: colors.page, borderRadius: radius.md, padding: spacing.md, gap: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
}));

/** Feature switch "Barcode scan" (Developer head, staff panel → Feature switches). */
export default function Scan() {
  return <FeatureScreen feature="scan" name="Barcode scan"><ScanContent /></FeatureScreen>;
}
