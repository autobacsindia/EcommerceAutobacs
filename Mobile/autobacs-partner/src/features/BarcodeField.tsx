/**
 * The product's barcode: type it, scan the one on the pack, or — when the pack
 * has none — create one (printable with Print labels). Never saves anything
 * itself; the server refuses a duplicate when the product is saved.
 */
import { useRef, useState } from 'react';
import { Modal, Platform, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { api, errorMessage } from '../api';
import { cleanScan, newShopBarcode } from './barcodes';
import { colors, radius, spacing, themed } from '../theme';
import { Button, Field, haptic, T } from '../ui';

export function BarcodeField({ value, onChange, error, label = 'Barcode', compact = false }: {
  value: string; onChange: (v: string) => void; error?: string; label?: string; compact?: boolean;
}) {
  const [scanning, setScanning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  const create = async () => {
    setBusy(true);
    setNote('');
    try {
      // Offer only a code none of your products uses (3 tries; a clash is ~1 in 100 billion).
      for (let i = 0; i < 3; i++) {
        const code = newShopBarcode();
        const r = await api.lookupCode(code);
        if (!r.matches.length) { onChange(code); setNote('Created for you. Print it with Print labels after saving.'); return; }
      }
      setNote('Could not find a free code. Try again.');
    } catch (e) {
      setNote(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: spacing.xs }}>
      <Field label={label} value={value} onChangeText={(v) => { setNote(''); onChange(v); }} error={error} autoCapitalize="characters" autoCorrect={false}
        maxLength={24} placeholder={compact ? 'none' : 'The number under the bars'} containerStyle={{ marginBottom: 0 }} />
      <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
        {Platform.OS !== 'web' ? <Button small variant="ghost" icon="scan-outline" label="Scan" onPress={() => setScanning(true)} /> : null}
        {!value ? <Button small variant="ghost" icon="sparkles-outline" label={compact ? 'Create' : 'Create one for me'} loading={busy} onPress={() => void create()} /> : null}
      </View>
      {note ? <T kind="caption">{note}</T> : null}
      {scanning ? <ScanSheet onCode={(c) => { onChange(c); setScanning(false); setNote(''); }} onClose={() => setScanning(false)} /> : null}
    </View>
  );
}

/** Full-screen camera that returns the first code it reads. */
export function ScanSheet({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const [permission, requestPermission] = useCameraPermissions();
  const lock = useRef(false);
  const onScan = ({ data }: BarcodeScanningResult) => {
    const c = cleanScan(data ?? '');
    if (lock.current || !c) return;
    lock.current = true;
    haptic.light();
    onCode(c);
  };
  return (
    <Modal animationType="slide" onRequestClose={onClose}>
      <View style={styles.sheet}>
        <T kind="h2" style={{ color: colors.white }}>Scan the barcode</T>
        {permission?.granted ? (
          <View style={styles.camera}>
            <CameraView style={StyleSheet.absoluteFill} facing="back" onBarcodeScanned={onScan}
              barcodeScannerSettings={{ barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'qr'] }} />
          </View>
        ) : (
          <View style={{ gap: spacing.sm }}>
            <T style={{ color: colors.white }}>{permission?.canAskAgain === false ? 'Camera access is off for this app. Turn it on in your phone settings, or type the code.' : 'Allow the camera to scan barcodes.'}</T>
            {permission?.canAskAgain !== false ? <Button label="Allow camera" icon="camera-outline" onPress={() => void requestPermission()} /> : null}
          </View>
        )}
        <Button label="Cancel" variant="outline" onPress={onClose} />
      </View>
    </Modal>
  );
}

const styles = themed(() => ({
  sheet: { flex: 1, backgroundColor: colors.darkSurface, padding: spacing.lg, paddingTop: 64, gap: spacing.md },
  camera: { height: 360, borderRadius: radius.lg, overflow: 'hidden' },
}));
