/**
 * Find a serial: type or scan one to see whose it is, where it is, whether it
 * was sold and until when its warranty runs, every move it was part of, and to
 * sell, move or take back that one unit.
 * Answers only for this supplier's own serials.
 */
import { useRef, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useLocalSearchParams } from 'expo-router';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../src/api';
import { serialsRoot } from '../src/features/listingCache';
import { UnitCard } from '../src/features/UnitCard';
import { colors, radius, spacing, themed } from '../src/theme';
import { Banner, Button, ErrorState, Field, haptic, Loading, T } from '../src/ui';
import { FeatureScreen } from '../src/featureFlags';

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
        : <UnitCard key={s.id} unit={s} />}
    </KeyboardAwareScrollView>
  );
}

const styles = themed(() => ({
  camera: { height: 260, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.darkSurface },
}));

/** Feature switch "Serials" (Developer head, staff panel → Feature switches). */
export default function FindSerial() {
  return <FeatureScreen feature="serials" name="Serials"><FindSerialContent /></FeatureScreen>;
}
