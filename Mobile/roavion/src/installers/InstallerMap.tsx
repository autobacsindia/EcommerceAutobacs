/**
 * Installer map, native (iOS/Android): the Leaflet page from mapHtml.ts inside a
 * WebView. The page only draws pins; a tap comes back as `onPick(slug)` and the
 * screen shows the card. Links never open inside the map — any navigation out
 * of the inline page is refused (the "© OpenStreetMap" credit included).
 */
import { forwardRef, memo, useImperativeHandle, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { colors, isDark } from '../theme';
import { mapHtml, type MapPoint } from './mapHtml';

export interface InstallerMapHandle {
  focus: (slug: string) => void;
  clear: () => void;
  showMe: (lat: number, lng: number) => void;
}

export interface InstallerMapProps {
  points: MapPoint[];
  single?: boolean;
  onPick?: (slug: string) => void;
}

const ORIGINS = ['about:*'];

const InstallerMap = forwardRef<InstallerMapHandle, InstallerMapProps>(function InstallerMap({ points, single, onPick }, ref) {
  // `WebView<object>`: the default type parameter makes its props `never` once a ref pins it (see Showroom3D).
  const web = useRef<WebView<object>>(null);
  // Rebuild the page only when the set of pins changes, not on every render.
  const key = points.map((p) => p.slug).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const html = useMemo(() => mapHtml(points, { green: colors.green, dark: isDark, single }), [key, single]);

  const post = (m: unknown) => web.current?.postMessage(JSON.stringify(m));
  useImperativeHandle(ref, () => ({
    focus: (slug) => post({ type: 'focus', slug }),
    clear: () => post({ type: 'clear' }),
    showMe: (lat, lng) => post({ type: 'me', lat, lng }),
  }));

  const onMessage = (e: WebViewMessageEvent) => {
    try {
      const m = JSON.parse(e.nativeEvent.data) as { type?: string; slug?: unknown };
      if (m.type === 'pick' && typeof m.slug === 'string') onPick?.(m.slug);
    } catch {
      // Not ours; ignore.
    }
  };

  return (
    <View style={s.fill} accessibilityLabel="Map of Autobacs installers" accessible={false}>
      <WebView
        ref={web}
        source={{ html }}
        originWhitelist={ORIGINS}
        onShouldStartLoadWithRequest={(req) => req.url.startsWith('about:')}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled={false}
        geolocationEnabled={false}
        allowsLinkPreview={false}
        setSupportMultipleWindows={false}
        overScrollMode="never"
        bounces={false}
        nestedScrollEnabled
        style={s.web}
        containerStyle={s.fill}
      />
    </View>
  );
});

export default memo(InstallerMap);

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: colors.card, overflow: 'hidden' },
  web: { flex: 1, backgroundColor: 'transparent' },
});
