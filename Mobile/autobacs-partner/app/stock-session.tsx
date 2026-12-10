/**
 * Scan-and-go stock: "Receive stock" when goods come in, "Stock count" when
 * walking the shelves. Scan (or type) a code → check the product → enter how many
 * → save → the camera is ready for the next one, with a running tally below.
 *
 * Each save is one server-confirmed stock move with its own key, so a retry after
 * a lost reply is not counted twice. The number shown is always the server's.
 */
import { useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { dashboardKey, reorderKey, stockReportRoot, storeListing } from '../src/features/listingCache';
import { itemsParam } from '../src/features/labels';
import {
  currentQty, deltaLabel, matchCode, MODE, moveFor, parseMode, parseQty, receivedLabelItems, summarize,
  type Hit, type SessionLine,
} from '../src/features/stockSession';
import { colors, radius, spacing } from '../src/theme';
import { Banner, Button, Card, Chips, ErrorState, Field, haptic, Loading, T } from '../src/ui';

const clean = (v: string) => v.replace(/[^0-9A-Za-z-]/g, '').slice(0, 60);
const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export default function StockSession() {
  const mode = parseMode(useLocalSearchParams<{ mode?: string }>().mode);
  const m = MODE[mode];
  const qc = useQueryClient();
  const [permission, requestPermission] = useCameraPermissions();
  const [code, setCode] = useState('');
  const [typed, setTyped] = useState('');
  const [pick, setPick] = useState<Hit | null>(null);
  const [qty, setQty] = useState(mode === 'receive' ? '1' : '');
  const [key, setKey] = useState(newKey);
  const [lines, setLines] = useState<SessionLine[]>([]);
  const lock = useRef(false); // the camera reports the same code many times a second

  const found = useQuery({
    queryKey: ['scan', code],
    queryFn: () => api.listListings({ q: code, limit: 10 }),
    enabled: !!code,
  });
  const hits = matchCode(found.data?.items ?? [], code);
  // One match is chosen for the supplier; several (same code on two products) ask.
  const hit = pick ?? (hits.length === 1 ? hits[0] : null);
  const listing = hit?.listing ?? null;
  const needsVariant = !!listing && listing.variants.length > 0 && !hit?.variantId;

  const reset = () => {
    lock.current = false;
    setCode('');
    setTyped('');
    setPick(null);
    setQty(mode === 'receive' ? '1' : '');
    setKey(newKey());
    save.reset();
  };

  const save = useMutation({
    mutationFn: () => {
      const n = parseQty(mode, qty);
      if (!listing || n === null) throw new Error('Enter how many.');
      return api.moveStock(listing.id, moveFor(mode, n, hit?.variantId ?? null, key));
    },
    meta: { haptic: true },
    onSuccess: (r) => {
      storeListing(qc, r.listing);
      void qc.invalidateQueries({ queryKey: ['stock-moves'] });
      void qc.invalidateQueries({ queryKey: dashboardKey });
      void qc.invalidateQueries({ queryKey: stockReportRoot });
      void qc.invalidateQueries({ queryKey: reorderKey });
      void qc.invalidateQueries({ queryKey: ['listings'] });
      setLines((old) => [{ key, listingId: r.move.listingId, variantId: r.move.variantId, title: r.move.title, variantName: r.move.variantName, delta: r.move.delta, qtyAfter: r.move.qtyAfter }, ...old.filter((l) => l.key !== key)]);
      reset();
    },
  });

  const onScan = (r: BarcodeScanningResult) => {
    if (lock.current) return;
    const v = clean(r.data);
    if (!v) return;
    lock.current = true;
    haptic.light();
    setCode(v);
  };

  const cameraOk = Platform.OS !== 'web' && permission?.granted;
  const total = summarize(lines);
  const n = parseQty(mode, qty);

  return (
    <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: m.title }} />
      {!code ? (
        <>
          <T kind="small">{m.hint}</T>
          {cameraOk ? (
            <View style={styles.camera}>
              <CameraView
                style={StyleSheet.absoluteFill}
                facing="back"
                barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'] }}
                onBarcodeScanned={onScan}
              />
              <View style={styles.frame} pointerEvents="none" />
            </View>
          ) : Platform.OS !== 'web' ? (
            <Card style={{ gap: spacing.sm }}>
              <T kind="body">Allow the camera to scan barcodes.</T>
              {permission?.canAskAgain === false
                ? <T kind="caption">Camera access is off for this app. Turn it on in your phone settings, or type the code below.</T>
                : <Button label="Allow camera" icon="camera-outline" onPress={() => void requestPermission()} />}
            </Card>
          ) : null}
          <Field label="Or type the barcode / SKU" value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false}
            returnKeyType="search" onSubmitEditing={() => clean(typed) && setCode(clean(typed))} />
          <Button label="Find" variant="outline" disabled={!clean(typed)} onPress={() => setCode(clean(typed))} />
        </>
      ) : found.isPending ? (
        <Loading />
      ) : found.isError ? (
        <ErrorState message={errorMessage(found.error)} onRetry={() => void found.refetch()} />
      ) : !hits.length ? (
        <>
          <Banner tone="info" title={`No product with code ${code}`}>Add it as a product first, then scan it again.</Banner>
          <Button label="Add a product with this barcode" icon="add" onPress={() => router.push({ pathname: '/listing/new', params: { barcode: code } })} />
          <Button label="Scan another" variant="ghost" onPress={reset} />
        </>
      ) : !listing ? (
        <>
          <T kind="label">More than one product has code {code}. Which one?</T>
          {hits.map((h) => (
            <Button key={`${h.listing.id}-${h.variantId ?? ''}`} label={h.listing.title} variant="outline" icon="cube-outline" onPress={() => setPick(h)} />
          ))}
          <Button label="Scan another" variant="ghost" onPress={reset} />
        </>
      ) : (
        <Card style={{ gap: spacing.sm }}>
          <T kind="h2">{listing.title}</T>
          <T kind="caption">Code {code}</T>
          {listing.variants.length ? (
            <Chips
              options={listing.variants.map((v) => ({ value: v.id, label: v.name }))}
              value={hit?.variantId ?? ''}
              onChange={(v) => setPick({ listing, variantId: v })}
            />
          ) : null}
          {!needsVariant ? (
            <>
              <T kind="small">You have {currentQty(listing, hit?.variantId ?? null)} now.</T>
              <Field label={m.qtyLabel} value={qty} onChangeText={(v) => setQty(v.replace(/\D/g, '').slice(0, 7))} keyboardType="number-pad" autoFocus
                returnKeyType="done" onSubmitEditing={() => n !== null && !save.isPending && save.mutate()} />
            </>
          ) : <T kind="small">Choose which one.</T>}
          {save.isError ? <Banner tone="error">{errorMessage(save.error)}</Banner> : null}
          <Button label={m.save} icon="checkmark" loading={save.isPending} disabled={needsVariant || n === null} onPress={() => save.mutate()} />
          <Button label="Skip, scan another" variant="ghost" onPress={reset} disabled={save.isPending} />
        </Card>
      )}

      {lines.length ? (
        <Card style={{ gap: spacing.xs }}>
          <T kind="label">
            This session: {total.products} saved
            {total.added ? ` · ${total.added} added` : ''}
            {total.removed ? ` · ${total.removed} fewer` : ''}
          </T>
          {lines.map((l) => (
            <View key={l.key} style={styles.row}>
              <T numberOfLines={1} style={{ flex: 1 }}>{l.title}{l.variantName ? ` · ${l.variantName}` : ''}</T>
              <T style={{ color: l.delta > 0 ? colors.green : l.delta < 0 ? colors.red : colors.muted }}>{deltaLabel(l.delta)}</T>
              <T kind="caption" style={{ width: 56, textAlign: 'right' }}>now {l.qtyAfter}</T>
            </View>
          ))}
          {mode === 'receive' && receivedLabelItems(lines).length ? (
            <Button label="Print labels for these" icon="barcode-outline" variant="outline" small
              onPress={() => router.push({ pathname: '/labels', params: { items: itemsParam(receivedLabelItems(lines)) } })} />
          ) : null}
        </Card>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  camera: { height: 320, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.ink },
  frame: { position: 'absolute', left: '12%', right: '12%', top: '35%', height: '30%', borderWidth: 2, borderColor: colors.white, borderRadius: radius.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 4 },
});
