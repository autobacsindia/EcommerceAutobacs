/**
 * Find a serial: type or scan one to see whose it is, where it is, whether it
 * was sold and until when its warranty runs, and every move it was part of.
 * Answers only for this supplier's own serials.
 */
import { useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { router, useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { serialsRoot } from '../src/features/listingCache';
import { shortDate } from '../src/features/enquiry';
import { SERIAL_STATUS_TEXT, warrantyText } from '../src/features/godowns';
import { colors, radius, spacing, themed } from '../src/theme';
import { Banner, Button, Card, ErrorState, Field, haptic, Loading, T } from '../src/ui';
import { FeatureScreen } from '../src/featureFlags';

const REASON: Record<string, string> = {
  opening: 'Opening stock', received: 'Received', returned: 'Returned to you', sold: 'Sold', damaged: 'Damaged', adjust: 'Adjusted', count: 'Counted', transfer: 'Moved',
};

function FindSerialContent() {
  const start = useLocalSearchParams<{ q?: string }>().q ?? '';
  const [typed, setTyped] = useState(start);
  const [q, setQ] = useState(start.trim());
  const [scanning, setScanning] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  const lock = useRef(false);
  const found = useQuery({ queryKey: [...serialsRoot, 'find', q.toUpperCase()], queryFn: () => api.findSerial(q), enabled: q.length > 0 });

  const onScan = ({ data }: BarcodeScanningResult) => {
    if (lock.current || !data) return;
    lock.current = true;
    haptic.light();
    setTyped(data.trim());
    setQ(data.trim());
    setScanning(false);
    setTimeout(() => { lock.current = false; }, 800);
  };
  const s = found.data;

  return (
    <KeyboardAwareScrollView bottomOffset={spacing.xl} contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }} keyboardShouldPersistTaps="handled">
      <Field label="Serial number" value={typed} onChangeText={setTyped} autoCapitalize="characters" autoCorrect={false}
        returnKeyType="search" onSubmitEditing={() => setQ(typed.trim())} containerStyle={{ marginBottom: 0 }} />
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Button label="Find" icon="search" style={{ flex: 1 }} disabled={!typed.trim()} onPress={() => setQ(typed.trim())} />
        {Platform.OS !== 'web' ? (
          <Button label={scanning ? 'Stop' : 'Scan'} icon="scan-outline" variant="outline" style={{ flex: 1 }}
            onPress={() => { if (!permission?.granted) void requestPermission(); setScanning(!scanning); }} />
        ) : null}
      </View>
      {scanning && permission?.granted ? (
        <View style={styles.camera}>
          <CameraView style={StyleSheet.absoluteFill} facing="back" onBarcodeScanned={onScan}
            barcodeScannerSettings={{ barcodeTypes: ['code128', 'code39', 'qr', 'ean13', 'datamatrix'] }} />
        </View>
      ) : null}

      {!q ? <T kind="small">Check a unit a customer brings back: who it was sold to is not stored, but when it was sold and the warranty end are.</T>
        : found.isPending ? <Loading />
        : found.isError ? <ErrorState message={errorMessage(found.error)} onRetry={() => void found.refetch()} />
        : !s ? <Banner tone="warn" title="Not found">{`No serial "${q}" in your stock records.`}</Banner>
        : (
          <>
            <Card style={{ gap: spacing.xs }}>
              <T kind="h2">{s.serial}</T>
              <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: '/listing/[id]', params: { id: s.listingId } })}>
                <T style={{ color: colors.green }}>{s.title}{s.variantName ? ` · ${s.variantName}` : ''}</T>
              </Pressable>
              <View style={styles.row}><T style={{ flex: 1 }}>Status</T><T kind="bodyBold">{SERIAL_STATUS_TEXT[s.status] ?? s.status}</T></View>
              <View style={styles.row}><T style={{ flex: 1 }}>{s.status === 'in_stock' ? 'Godown' : 'Last at'}</T><T kind="bodyBold">{s.godownName}</T></View>
              {s.receivedAt ? <View style={styles.row}><T style={{ flex: 1 }}>First received</T><T>{shortDate(s.receivedAt)}</T></View> : null}
              {s.soldAt ? <View style={styles.row}><T style={{ flex: 1 }}>Sold</T><T>{shortDate(s.soldAt)}</T></View> : null}
              {s.status === 'sold' ? <Banner tone={s.warrantyUntil && s.warrantyUntil >= new Date().toISOString().slice(0, 10) ? 'info' : 'warn'}>{warrantyText(s.warrantyUntil, s.warrantyMonths)}</Banner> : null}
            </Card>
            <Card style={{ gap: 4 }}>
              <T kind="label">History</T>
              {s.history.map((h, i) => (
                <View key={`${h.at}-${i}`} style={styles.row}>
                  <T style={{ flex: 1 }}>{REASON[h.reason] ?? h.reason}{h.toGodownName ? ` · ${h.godownName} → ${h.toGodownName}` : ` · ${h.godownName}`}</T>
                  <T kind="caption">{shortDate(h.at)}</T>
                </View>
              ))}
            </Card>
          </>
        )}
    </KeyboardAwareScrollView>
  );
}

const styles = themed(() => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 3 },
  camera: { height: 260, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.darkSurface },
}));

/** Feature switch "Serials" (Developer head, staff panel → Feature switches). */
export default function FindSerial() {
  return <FeatureScreen feature="serials" name="Serials"><FindSerialContent /></FeatureScreen>;
}
