/**
 * Scan serial numbers one after another into a list: the camera stays open, each
 * new code is added once, and a code already in the list is ignored.
 */
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { cleanScan } from './barcodes';
import { addSerial, serialKey } from './godowns';
import { colors, radius, themed } from '../theme';
import { Button, haptic, T } from '../ui';

export function SerialScanner({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const [on, setOn] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();
  if (Platform.OS === 'web') return null;
  const add = (raw: string) => {
    const code = cleanScan(raw);
    if (!code || value.some((v) => serialKey(v) === serialKey(code))) return;
    const r = addSerial(value, code);
    if (r.error) return;
    haptic.light();
    onChange(r.list);
  };
  return (
    <View style={{ gap: 8 }}>
      <Button small variant="outline" icon="scan-outline" label={on ? 'Stop scanning' : 'Scan serials'} style={{ alignSelf: 'flex-start' }}
        onPress={() => {
          if (!permission?.granted) void requestPermission();
          setOn(!on);
        }} />
      {on && permission?.granted ? (
        <View style={styles.camera}>
          <CameraView style={StyleSheet.absoluteFill} facing="back" onBarcodeScanned={(r) => add(r.data)}
            barcodeScannerSettings={{ barcodeTypes: ['qr', 'code128', 'code39', 'ean13', 'datamatrix'] }} />
        </View>
      ) : on && permission?.canAskAgain === false ? (
        <T kind="caption">Camera access is off for this app. Turn it on in your phone settings, or type the numbers.</T>
      ) : null}
    </View>
  );
}

const styles = themed(() => ({
  camera: { height: 220, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: colors.darkSurface },
}));
