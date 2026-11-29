import { Image, Text, View } from 'react-native';
import { colors, font } from '../theme';
import { initials } from './format';

/** Profile photo, or initials when there is none. */
export function Avatar({ name, url, size = 40 }: { name: string; url?: string; size?: number }) {
  if (url) {
    return <Image source={{ uri: url }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.greenSoft }} accessibilityIgnoresInvertColors />;
  }
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontFamily: font.bold, fontSize: size * 0.34, color: colors.green }}>{initials(name)}</Text>
    </View>
  );
}
