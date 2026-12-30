/**
 * Map of the employee's work sites (green circles = where clock-in is allowed)
 * and their live position (blue dot). A branded vector map in a WebView, with
 * the older OpenStreetMap picture map as its backup — no API key either way.
 * Over the map sit a small legend and a round button that brings both the
 * person and their work site back into view.
 * If the map cannot load (no internet, CDN blocked) it says so; the sign above
 * it still works because that needs only GPS.
 */
import { useEffect, useMemo, useRef, useState, type ComponentType, type Ref } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { WebView as RNWebView } from 'react-native-webview';
import type { WorkSite } from '../api/types';
import type { Fix } from '../lib/geofence';
import { MAP_BASE_URL, parsePick, RECENTER_SCRIPT, setMeScript, siteMapFallbackHtml, siteMapHtml } from '../lib/mapHtml';
import { colors, radius, spacing, themed } from '../theme';
import { T } from './index';
import { Pressable } from './selectable';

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

/** Tall enough to show the pin, its name and the whole allowed circle at once. */
const MAP_HEIGHT = 230;

/** `onPick`: HR is placing a site, so a tap on the map answers with the place. `setup` = HR's view, without "You". */
export function SiteMap({ sites, fix, height = MAP_HEIGHT, setup, onPick }: {
  sites: WorkSite[]; fix: Fix | null; height?: number; setup?: boolean; onPick?: (place: { lat: number; lng: number }) => void;
}) {
  const ref = useRef<MapWebViewHandle>(null);
  // Which page finished loading / failed — so a rebuilt page starts fresh.
  const [readyFor, setReadyFor] = useState<string | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  // Rebuild the page only when the sites themselves change, not on every fix.
  const sitesKey = JSON.stringify(sites.map((s) => [s.id, s.lat, s.lng, s.radiusM, s.name]));
  // The branded vector map first; the picture-tile map if that one cannot start.
  const [fallbackFor, setFallbackFor] = useState<string | null>(null);
  const useFallback = fallbackFor === sitesKey;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const html = useMemo(() => (useFallback ? siteMapFallbackHtml(sites) : siteMapHtml(sites)), [sitesKey, useFallback]);
  const giveUp = () => (useFallback ? setFailedFor(html) : setFallbackFor(sitesKey));

  const ready = readyFor === html;
  const failed = failedFor === html;

  useEffect(() => {
    if (ready && fix) ref.current?.injectJavaScript(setMeScript(fix.lat, fix.lng, fix.accuracyM));
  }, [ready, fix]);

  if (Platform.OS === 'web') return null;

  return (
    // The shadow lives on the outer box; the inner one clips the map to the rounded corners.
    <View style={[st.shadow, { height }]}>
      <View style={st.clip}>
        {failed ? (
          <View style={st.center}>
            <View style={st.failIcon}>
              <Ionicons name="cloud-offline-outline" size={22} color={colors.muted} />
            </View>
            <T kind="label" style={{ textAlign: 'center' }}>The map could not load</T>
            <T kind="small" style={{ textAlign: 'center' }}>{setup ? 'Check your internet. You can still type the place.' : 'Check your internet. The sign above still works.'}</T>
          </View>
        ) : (
          <>
            <WebView
              ref={ref}
              originWhitelist={['*']}
              source={{ html, baseUrl: MAP_BASE_URL }}
              onMessage={(e) => {
                const m = e.nativeEvent.data;
                if (m === 'ready') setReadyFor(html);
                else if (m === 'error') giveUp();
                else {
                  const place = onPick ? parsePick(m) : null;
                  if (place) onPick!(place);
                }
              }}
              onError={giveUp}
              // Links inside the map (the OSM credit) must not open the web in this box.
              onShouldStartLoadWithRequest={(r) => r.url === 'about:blank' || r.url.startsWith(MAP_BASE_URL)}
              javaScriptEnabled
              domStorageEnabled={false}
              scrollEnabled={false}
              nestedScrollEnabled
              setSupportMultipleWindows={false}
              accessibilityLabel={setup ? 'Map of the work sites' : 'Map of your work site and where you are'}
              style={{ flex: 1, backgroundColor: colors.page }}
            />
            {ready ? (
              <>
                <View style={st.legend} pointerEvents="none" accessible accessibilityLabel={setup ? 'Green is where staff can clock in.' : 'Green is your work area. Blue is you.'}>
                  <View style={[st.dot, { backgroundColor: colors.green }]} />
                  <T kind="caption" style={st.legendText}>Work area</T>
                  {setup ? null : (
                    <>
                      <View style={[st.dot, { backgroundColor: colors.info, marginLeft: 8 }]} />
                      <T kind="caption" style={st.legendText}>You</T>
                    </>
                  )}
                </View>
                <Pressable
                  onPress={() => ref.current?.injectJavaScript(RECENTER_SCRIPT)}
                  accessibilityRole="button"
                  accessibilityLabel={setup ? 'Show the work sites' : 'Show me and my work site'}
                  hitSlop={8}
                  style={({ pressed }) => [st.fab, pressed && { opacity: 0.7 }]}
                >
                  <Ionicons name="locate" size={20} color={colors.green} />
                </Pressable>
              </>
            ) : (
              <View style={[StyleSheet.absoluteFill, st.center, { backgroundColor: colors.page }]} pointerEvents="none">
                <ActivityIndicator color={colors.green} />
                <T kind="small">Loading the map…</T>
              </View>
            )}
          </>
        )}
      </View>
    </View>
  );
}

const float = () => ({
  backgroundColor: colors.card,
  shadowColor: colors.ink,
  shadowOpacity: 0.14,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 3 },
  elevation: 3,
}) as const;

const st = themed(() => StyleSheet.create({
  shadow: {
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    shadowColor: colors.ink,
    shadowOpacity: 0.1,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 3,
  },
  clip: { flex: 1, borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: 6 },
  failIcon: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  legend: { ...float(), position: 'absolute', top: 10, left: 10, flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill },
  legendText: { color: colors.ink2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  fab: { ...float(), position: 'absolute', right: 10, bottom: 22, width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
}));
