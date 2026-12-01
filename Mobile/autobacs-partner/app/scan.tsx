/**
 * Scan a product barcode: finds your product with that barcode / SKU, or offers
 * to add a new one with the barcode filled in. Typing the code works too (web,
 * no camera permission, damaged label).
 */
import { useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { colors, radius, spacing } from '../src/theme';
import { Banner, Button, Card, ErrorState, Field, haptic, Loading, T } from '../src/ui';

const clean = (v: string) => v.replace(/[^0-9A-Za-z-]/g, '').slice(0, 60);

export default function Scan() {
  const [permission, requestPermission] = useCameraPermissions();
  const [code, setCode] = useState('');
  const [typed, setTyped] = useState('');
  const lock = useRef(false); // the camera reports the same code many times a second

  const onScan = (r: BarcodeScanningResult) => {
    if (lock.current) return;
    const v = clean(r.data);
    if (!v) return;
    lock.current = true;
    haptic.light();
    setCode(v);
  };
  const again = () => { lock.current = false; setCode(''); setTyped(''); };

  const found = useQuery({
    queryKey: ['scan', code],
    queryFn: () => api.listListings({ q: code, limit: 10 }),
    enabled: !!code,
  });
  // Exact matches first: the search also matches parts of names.
  const exact = (found.data?.items ?? []).filter((l) => [l.barcode, l.sku, ...l.variants.flatMap((v) => [v.barcode, v.sku])].some((x) => x && x.toLowerCase() === code.toLowerCase()));

  const cameraOk = Platform.OS !== 'web' && permission?.granted;

  return (
    <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
      {!code ? (
        <>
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
      ) : (
        <>
          <Card style={{ gap: 4 }}>
            <T kind="caption">Code</T>
            <T kind="h2" selectable>{code}</T>
          </Card>
          {found.isPending ? <Loading /> : found.isError ? <ErrorState message={errorMessage(found.error)} onRetry={() => void found.refetch()} /> : exact.length ? (
            <>
              <T kind="label">{exact.length === 1 ? 'Your product' : 'Your products with this code'}</T>
              {exact.map((l) => (
                <Button key={l.id} label={l.title} variant="outline" icon="cube-outline"
                  onPress={() => router.replace({ pathname: '/listing/[id]', params: { id: l.id } })} />
              ))}
            </>
          ) : (
            <Banner tone="info" title="Not in your products yet">You can add it now — the barcode is filled in for you.</Banner>
          )}
          {!found.isPending && !exact.length ? (
            <Button label="Add a product with this barcode" icon="add" onPress={() => router.replace({ pathname: '/listing/new', params: { barcode: code } })} />
          ) : null}
          <Button label="Scan another" variant="ghost" onPress={again} />
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  camera: { height: 320, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.ink },
  frame: { position: 'absolute', left: '12%', right: '12%', top: '35%', height: '30%', borderWidth: 2, borderColor: colors.white, borderRadius: radius.md },
});
