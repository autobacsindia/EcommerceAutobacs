/** A QR code drawn with plain boxes: black on white in light and dark mode, with the white border scanners need. */
import { View } from 'react-native';
import { qrRows, runs } from '../lib/qrCoupons';

const QUIET = 4;

export function QrCode({ text, label, size = 260 }: { text: string; label: string; size?: number }) {
  const rows = qrRows(text);
  // Whole pixels, or thin white lines show between the boxes.
  const cell = Math.max(2, Math.floor(size / (rows.length + QUIET * 2)));
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ alignSelf: 'center', backgroundColor: '#ffffff', padding: cell * QUIET }}>
      {rows.map((row, y) => (
        <View key={y} style={{ flexDirection: 'row', height: cell }}>
          {runs(row).map((r, i) => <View key={i} style={{ width: r.length * cell, height: cell, backgroundColor: r.dark ? '#000000' : '#ffffff' }} />)}
        </View>
      ))}
    </View>
  );
}
