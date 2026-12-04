/**
 * Map of the employee's work sites (green circles = where clock-in is allowed)
 * and their live position (blue dot). OpenStreetMap in a WebView — no API key.
 * If the map cannot load (no internet, CDN blocked) it says so; the sign above
 * it still works because that needs only GPS.
 */
import { useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from 'react';
import { Platform, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView as RNWebView } from 'react-native-webview';
import type { WorkSite } from '../api/types';
import type { Fix } from '../lib/geofence';
import { MAP_BASE_URL, setMeScript, siteMapHtml } from '../lib/mapHtml';
import { colors, radius } from '../theme';
import { T } from './index';

/**
 * react-native-webview 14's published props are the intersection of its iOS,
 * Android and Windows props, which collapses to `never` against React Native
 * 0.88's types. These are the props this map uses, typed by hand.
 */
type MapWebViewHandle = { injectJavaScript: (js: string) => void };
type MapWebViewProps = {
  originWhitelist: string[];
  source: { html: string; baseUrl: string };
  onMessage: (e: { nativeEvent: { data: string } }) => void;
  onError: () => void;
  onShouldStartLoadWithRequest: (r: { url: string }) => boolean;
  javaScriptEnabled: boolean;
  domStorageEnabled: boolean;
  scrollEnabled: boolean;
  nestedScrollEnabled: boolean;
  setSupportMultipleWindows: boolean;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
};
const WebView = RNWebView as unknown as ComponentType<MapWebViewProps & { ref?: Ref<MapWebViewHandle> }>;

export function SiteMap({ sites, fix, height = 200 }: { sites: WorkSite[]; fix: Fix | null; height?: number }) {
  const ref = useRef<MapWebViewHandle>(null);
  // Which page finished loading / failed — so a rebuilt page starts fresh.
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  // Rebuild the page only when the sites themselves change, not on every fix.
  const sitesKey = JSON.stringify(sites.map((s) => [s.id, s.lat, s.lng, s.radiusM, s.name]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const html = useMemo(() => siteMapHtml(sites), [sitesKey]);

  const ready = readyFor === html;
  const failed = failedFor === html;

  useEffect(() => {
    if (ready && fix) ref.current?.injectJavaScript(setMeScript(fix.lat, fix.lng, fix.accuracyM));
  }, [ready, fix]);

  if (Platform.OS === 'web') return null;

  return (
    <View style={{ height, borderRadius: radius.md, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page }}>
      {failed ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 12 }}>
          <T kind="small" style={{ textAlign: 'center' }}>The map could not load. Check your internet. The sign above still works.</T>
        </View>
      ) : (
        <WebView
          ref={ref}
          originWhitelist={['*']}
          source={{ html, baseUrl: MAP_BASE_URL }}
          onMessage={(e) => {
            const m = e.nativeEvent.data;
            if (m === 'ready') setReadyFor(html);
            else if (m === 'error') setFailedFor(html);
          }}
          onError={() => setFailedFor(html)}
          // Links inside the map (the OSM credit) must not open the web in this box.
          onShouldStartLoadWithRequest={(r) => r.url === 'about:blank' || r.url.startsWith(MAP_BASE_URL)}
          javaScriptEnabled
          domStorageEnabled={false}
          scrollEnabled={false}
          nestedScrollEnabled
          setSupportMultipleWindows={false}
          accessibilityLabel="Map of your work site and where you are"
        />
      )}
    </View>
  );
}
