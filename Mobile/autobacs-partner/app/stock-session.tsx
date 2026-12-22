/**
 * Scan-and-go stock: "Receive stock" when goods come in, "Stock count" when
 * walking the shelves. Scan (or type) a code → check the product → enter how many
 * → save → the camera is ready for the next one, with a running tally below.
 *
 * Each save is one server-confirmed stock move with its own key, so a retry after
 * a lost reply is not counted twice. The number shown is always the server's.
 */
import { useRef, useState } from 'react';
import { Platform, StyleSheet, Switch, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { newKey } from '../src/lib/moveKey';
import { listingKey, scanRoot, serialsRoot } from '../src/features/listingCache';
import { useStockSaved } from '../src/features/useStockSaved';
import { itemsParam, unitsParam } from '../src/features/labels';
import { canBeBarcode, cleanScan as clean, scannerGun } from '../src/features/barcodes';
import { godownLabel, MAIN, SERIALS_PER_MOVE } from '../src/features/godowns';
import { GodownChips, hasGodowns, SerialList, useGodowns } from '../src/features/StockPickers';
import {
  deltaLabel, earlierCount, sessionQty, matchCode, MODE, moveFor, parseMode, parseQty, receivedLabelItems, serialMoveFor, summarize,
  type Hit, type SessionLine,
} from '../src/features/stockSession';
import { colors, radius, spacing, themed } from '../src/theme';
import { Banner, Button, Card, Chips, ErrorState, Field, haptic, Loading, T, type InputHandle } from '../src/ui';
import { FeatureScreen, useFeature } from '../src/featureFlags';

function StockSessionContent() {
  const labelsOn = useFeature('labels');
  const params = useLocalSearchParams<{ mode?: string; serial?: string; take?: string; godown?: string }>();
  // Counting inside a stock take: every count is tagged with it, at its own godown.
  const take = params.mode === 'count' ? params.take : undefined;
  const mode = parseMode(params.mode);
  const m = MODE[mode];
  const saved = useStockSaved();
  const [permission, requestPermission] = useCameraPermissions();
  const [code, setCode] = useState('');
  const [typed, setTyped] = useState('');
  const [pick, setPick] = useState<Hit | null>(null);
  const [qty, setQty] = useState(mode === 'receive' ? '1' : '');
  const [key, setKey] = useState(newKey);
  // A product tracked by serial number: the units scanned, or new codes made by the server.
  const [serials, setSerials] = useState<string[]>(params.serial ? [params.serial] : []);
  const [makeCodes, setMakeCodes] = useState(!params.serial);
  const [lines, setLines] = useState<SessionLine[]>([]);
  // Which godown this session books into; stays chosen from scan to scan.
  const godowns = useGodowns();
  const multi = hasGodowns(godowns.data);
  const [godown, setGodown] = useState(take ? params.godown || MAIN : MAIN);
  // Same product on a second shelf: add to what was counted earlier in this session.
  const [addTo, setAddTo] = useState(true);
  const lock = useRef(false); // the camera reports the same code many times a second
  // Scanner gun (USB / Bluetooth): it types the code + Enter into the focused box.
  const [gun, setGun] = useState(scannerGun.get() || Platform.OS === 'web');
  const codeBox = useRef<InputHandle>(null);

  const found = useQuery({
    queryKey: [...scanRoot, code.toLowerCase()],
    queryFn: () => api.lookupCode(code),
    enabled: !!code,
  });
  // The server matches exactly; matchCode picks the variant whose own code it is.
  const hits = matchCode((found.data?.matches ?? []).map((x) => x.listing), code);
  // One match is chosen for the supplier; several (same code on two products) ask.
  // A unit's own QR: it stands for its product, with that unit already in the list.
  const unit = hits.length ? null : found.data?.unit ?? null;
  const unitListing = useQuery({ queryKey: listingKey(unit?.listingId ?? ''), queryFn: () => api.getListing(unit?.listingId ?? ''), enabled: !!unit && mode === 'count' });
  const unitHit: Hit | null = unit && unitListing.data ? { listing: unitListing.data, variantId: unit.variantId } : null;
  const hit = pick ?? unitHit ?? (hits.length === 1 ? hits[0] : null);
  const listing = hit?.listing ?? null;
  const tracked = listing?.serialTracked === true;
  const making = tracked && mode === 'receive' && makeCodes;
  const bySerial = tracked && !making;
  // In a count, the unit whose QR was scanned is on the shelf by definition.
  const listed = unitHit && !serials.includes(unit!.serial) ? [unit!.serial, ...serials] : serials;
  const inStock = useQuery({
    queryKey: [...serialsRoot, listing?.id ?? '', 'in_stock'],
    queryFn: () => api.listSerials(listing!.id, { status: 'in_stock', limit: 100 }),
    enabled: bySerial && mode === 'count',
  });
  const needsVariant = !!listing && listing.variants.length > 0 && !hit?.variantId;

  const reset = () => {
    lock.current = false;
    setCode('');
    setTyped('');
    setPick(null);
    setQty(mode === 'receive' ? '1' : '');
    setKey(newKey());
    setSerials([]);
    save.reset();
    if (gun) setTimeout(() => codeBox.current?.focus(), 0);
  };

  const n = parseQty(mode, qty);
  const earlier = take && listing && !bySerial ? earlierCount(lines, listing.id, hit?.variantId ?? null) : null;
  const adding = !!earlier && addTo;
  const ready = bySerial ? mode === 'count' || listed.length > 0 : n !== null && (!making || n <= SERIALS_PER_MOVE);

  const save = useMutation({
    mutationFn: () => {
      if (!listing || !ready) throw new Error('Enter how many.');
      if (tracked) return api.moveStock(listing.id, serialMoveFor(mode, bySerial ? listed : null, n ?? 0, hit?.variantId ?? null, key, multi ? godown : MAIN, take));
      return api.moveStock(listing.id, moveFor(mode, adding ? sessionQty(listing, hit?.variantId ?? null, godown, multi) + (n ?? 0) : n ?? 0, hit?.variantId ?? null, key, multi ? godown : MAIN, take));
    },
    meta: { haptic: true },
    onSuccess: (r) => {
      saved(r);
      setLines((old) => [{ key, listingId: r.move.listingId, variantId: r.move.variantId, title: r.move.title, variantName: r.move.variantName, delta: r.move.delta, qtyAfter: r.move.qtyAfter, counted: mode === 'count' ? r.move.qty : undefined, moveId: r.move.id, units: r.move.serials.length }, ...old.filter((l) => l.key !== key)]);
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

  const cameraOk = Platform.OS !== 'web' && permission?.granted && !gun;
  const total = summarize(lines);

  return (
    <KeyboardAwareScrollView bottomOffset={spacing.xl} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: take ? 'Stock take' : m.title }} />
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
          ) : Platform.OS !== 'web' && !gun ? (
            <Card style={{ gap: spacing.sm }}>
              <T kind="body">Allow the camera to scan barcodes.</T>
              {permission?.canAskAgain === false
                ? <T kind="caption">Camera access is off for this app. Turn it on in your phone settings, or type the code below.</T>
                : <Button label="Allow camera" icon="camera-outline" onPress={() => void requestPermission()} />}
            </Card>
          ) : null}
          {Platform.OS !== 'web' ? (
            <View style={styles.gun}>
              <T style={{ flex: 1 }}>I use a scanner gun</T>
              <Switch value={gun} onValueChange={(on) => { scannerGun.set(on); setGun(on); }} accessibilityLabel="I use a scanner gun" />
            </View>
          ) : null}
          <Field ref={codeBox} label={gun ? 'Scan now (or type the code and press Enter)' : 'Or type the barcode / SKU'} value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false}
            autoFocus={gun} blurOnSubmit={false} showSoftInputOnFocus={!gun || Platform.OS === 'web'}
            returnKeyType="search" onSubmitEditing={() => clean(typed) && setCode(clean(typed))} />
          <Button label="Find" variant="outline" disabled={!clean(typed)} onPress={() => setCode(clean(typed))} />
        </>
      ) : found.isPending ? (
        <Loading />
      ) : found.isError ? (
        <ErrorState message={errorMessage(found.error)} onRetry={() => void found.refetch()} />
      ) : unit && mode === 'receive' ? (
        <>
          <Banner tone="info" title={`${unit.serial} is already in your records`}>{unit.title}</Banner>
          <Button label="Open this unit" icon="qr-code-outline" onPress={() => router.push({ pathname: '/serials', params: { q: unit.serial } })} />
          <Button label="Scan another" variant="ghost" onPress={reset} />
        </>
      ) : unit && unitListing.isPending ? (
        <Loading />
      ) : unit && unitListing.isError ? (
        <ErrorState message={errorMessage(unitListing.error)} onRetry={() => void unitListing.refetch()} />
      ) : !hits.length && !unit ? (
        <>
          <Banner tone="info" title={`No product with code ${code}`}>Add it as a product first, then scan it again.</Banner>
          {canBeBarcode(code) ? <Button label="Add a product with this barcode" icon="add" onPress={() => router.push({ pathname: '/listing/new', params: { barcode: code } })} /> : null}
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
              onChange={(v) => { setPick({ listing, variantId: v }); setSerials([]); }}
            />
          ) : null}
          {!needsVariant ? (
            <>
              {take ? null : <GodownChips label={mode === 'receive' ? 'Into' : 'At'} value={godown} onChange={setGodown} />}
              <T kind="small">
                You have {sessionQty(listing, hit?.variantId ?? null, godown, multi)} now{multi ? ` at ${godownLabel(godowns.data, godown)}` : ''}.
              </T>
              {earlier ? (
                <>
                  <T kind="small">You counted {earlier.counted} earlier in this stock take.</T>
                  <Chips options={[{ value: 'add' as const, label: `Add to ${earlier.counted}` }, { value: 'all' as const, label: 'Count again' }]} value={addTo ? 'add' : 'all'} onChange={(v) => setAddTo(v === 'add')} />
                </>
              ) : null}
              {tracked && mode === 'receive' ? (
                <Chips options={[{ value: 'make' as const, label: 'Make new codes' }, { value: 'have' as const, label: 'They have serials' }]}
                  value={makeCodes ? 'make' : 'have'} onChange={(v) => setMakeCodes(v === 'make')} />
              ) : null}
              {making ? <T kind="caption">Each unit gets its own code. Print the QR labels after saving.</T> : null}
              {bySerial ? (
                <SerialList label={mode === 'count' ? 'Every serial on the shelf' : 'Serial number of each unit'} value={listed} onChange={setSerials}
                  hint={mode === 'count' ? 'Serials you do not list are marked missing at this godown.' : undefined}
                  pick={(inStock.data?.items ?? []).filter((u) => (!multi || u.godownId === godown) && (u.variantId ?? null) === (hit?.variantId ?? null))} />
              ) : <Field label={adding ? 'How many more on this shelf' : m.qtyLabel} value={qty} onChangeText={(v) => setQty(v.replace(/\D/g, '').slice(0, 7))} keyboardType="number-pad" autoFocus
                returnKeyType="done" onSubmitEditing={() => ready && !save.isPending && save.mutate()} />}
            </>
          ) : <T kind="small">Choose which one.</T>}
          {save.isError ? <Banner tone="error">{errorMessage(save.error)}</Banner> : null}
          <Button label={m.save} icon="checkmark" loading={save.isPending} disabled={needsVariant || !ready} onPress={() => save.mutate()} />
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
            <View key={l.key}>
            <View style={styles.row}>
              <T numberOfLines={1} style={{ flex: 1 }}>{l.title}{l.variantName ? ` · ${l.variantName}` : ''}</T>
              <T style={{ color: l.delta > 0 ? colors.green : l.delta < 0 ? colors.red : colors.muted }}>{deltaLabel(l.delta)}</T>
              <T kind="caption" style={{ width: 56, textAlign: 'right' }}>now {l.qtyAfter}</T>
            </View>
            {labelsOn && mode === 'receive' && l.units && l.moveId ? (
              <Button small variant="ghost" icon="qr-code-outline" label={`Print ${l.units} QR label${l.units === 1 ? '' : 's'}`} style={{ alignSelf: 'flex-start' }}
                onPress={() => router.push({ pathname: '/labels', params: { units: unitsParam({ moveId: l.moveId ?? '' }), count: String(l.units) } })} />
            ) : null}
            </View>
          ))}
          {labelsOn && mode === 'receive' && receivedLabelItems(lines).length ? (
            <Button label="Print labels for these" icon="barcode-outline" variant="outline" small
              onPress={() => router.push({ pathname: '/labels', params: { items: itemsParam(receivedLabelItems(lines)) } })} />
          ) : null}
        </Card>
      ) : null}
    </KeyboardAwareScrollView>
  );
}

const styles = themed(() => ({
  gun: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  camera: { height: 320, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.darkSurface },
  frame: { position: 'absolute', left: '12%', right: '12%', top: '35%', height: '30%', borderWidth: 2, borderColor: colors.white, borderRadius: radius.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 4 },
}));

/** A stock COUNT follows the "Stock count" switch (Developer head); receiving stock does not. */
export default function StockSession() {
  const mode = parseMode(useLocalSearchParams<{ mode?: string }>().mode);
  if (mode !== 'count') return <StockSessionContent />;
  return <FeatureScreen feature="stock-count" name="Stock count"><StockSessionContent /></FeatureScreen>;
}
