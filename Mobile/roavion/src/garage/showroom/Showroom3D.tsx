/**
 * The 3D stage, native (iOS/Android): the bundled three.js scene inside a WebView.
 *
 * Why a WebView and not expo-gl: react-native-webview is already in the app (no
 * new native module, works in Expo Go), WebGL in the system browser is the most
 * battle-tested 3D path on both platforms, and it will load artist-made .glb
 * models (textures included) without a native image-decoding workaround.
 *
 * The page is built ONCE; later changes are pushed in with injectJavaScript so
 * the car never reloads or loses the angle the customer turned it to.
 */
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { colors } from '../../theme';
import { readModelBase64 } from './modelFile';
import type { WheelSetup } from '../wheels';
import { MODEL_FAILED_SCRIPT, modelChunkScripts, setFocusScript, setInsetsScript, setPaintScript, setLooksScript, setPartsScript, setViewScript, setWheelsScript, showroomHtml, STAGE_BG, tourScript } from './showroomHtml';

const ORIGINS = ['about:*'];

export interface Showroom3DProps {
  /** Car slug (slots.ts). */
  car: string;
  /** Bundled .glb for this car, or null to show the drawn sample car. */
  modelAsset: number | null;
  parts: string[];
  /** Version and finish of each fitted part, by slot. */
  looks: Record<string, { version: string; finish: string }>;
  /** The slot being browsed ('paint' for colours, the whole car): the camera glides to it. */
  focus: string;
  /** Bumped to glide to `focus` again (a part was just fitted) when the key itself has not changed. */
  focusSeq: number;
  paint: string;
  /** The wheel look; changes are pushed in like the paint. */
  wheels: WheelSetup;
  still: boolean;
  /** Share of the screen (0–0.8) the app's own controls cover, so the car is framed in what is left. */
  insetTop: number;
  insetBottom: number;
  /** Night mode: the studio lights go down and the car's lamps come on. */
  night: boolean;
  /** Before/after: show the car as it left the factory, without the build. */
  stock: boolean;
  /** A camera tour over these slots; a new `n` starts it again. */
  tour: { n: number; keys: string[] } | null;
  onReady: () => void;
  /** WebGL is unavailable on this phone, or the 3D page crashed twice. */
  onError: () => void;
  /** The customer tapped a fitted part on the car (its slot key). */
  onPick: (key: string) => void;
  /** The tour reached its end or the customer took over. */
  onTourEnd: () => void;
}

const SLOT_KEY = /^[a-z0-9-]{1,40}$/;

function Showroom3D({ car, modelAsset, focus, focusSeq, parts, looks, paint, wheels, still, insetTop, insetBottom, night, stock, tour, onReady, onError, onPick, onTourEnd }: Showroom3DProps) {
  // `WebView<object>`: the class's default type parameter makes its props `never` once a ref pins it.
  const web = useRef<WebView<object>>(null);
  const [ready, setReady] = useState(false);
  // Built once from the first props; later changes are injected, not re-rendered.
  // `page.n` goes up when the page is rebuilt after the OS kills the WebView (low memory).
  const [page, setPage] = useState(() => ({ n: 0, html: showroomHtml({ car, model: modelAsset != null, parts, looks, paint, wheels, accent: colors.green, still, insetTop, insetBottom }) }));

  // Looks before parts, so a part fitted together with its version is built once.
  useEffect(() => {
    if (ready) web.current?.injectJavaScript(setLooksScript(looks));
  }, [ready, looks]);

  useEffect(() => {
    if (ready) web.current?.injectJavaScript(setPartsScript(parts));
  }, [ready, parts]);

  useEffect(() => {
    if (ready) web.current?.injectJavaScript(setFocusScript(focus));
  }, [ready, focus, focusSeq]);

  useEffect(() => {
    if (ready) web.current?.injectJavaScript(setPaintScript(paint));
  }, [ready, paint]);

  useEffect(() => {
    if (ready) web.current?.injectJavaScript(setWheelsScript(wheels));
  }, [ready, wheels]);

  useEffect(() => {
    if (ready) web.current?.injectJavaScript(setInsetsScript(insetTop, insetBottom));
  }, [ready, insetTop, insetBottom]);

  useEffect(() => {
    if (ready) web.current?.injectJavaScript(setViewScript(night, stock));
  }, [ready, night, stock]);

  useEffect(() => {
    if (ready && tour) web.current?.injectJavaScript(tourScript(tour.keys));
  }, [ready, tour]);

  /**
   * The page asked for the car model: read the bundled file and hand it in, piece
   * by piece. Any failure tells the page, which then shows the drawn car.
   */
  const sendModel = useCallback(() => {
    const view = web.current;
    if (!view) return;
    if (modelAsset == null) {
      view.injectJavaScript(MODEL_FAILED_SCRIPT);
      return;
    }
    readModelBase64(modelAsset)
      .then((b64) => {
        const scripts = modelChunkScripts(b64);
        if (scripts.length === 0) throw new Error('model file is empty or not base64');
        // Read the ref again: the page may have been rebuilt while the file was read.
        scripts.forEach((js) => web.current?.injectJavaScript(js));
      })
      .catch((err: unknown) => {
        if (__DEV__) console.warn('[showroom] could not read the car model', err);
        web.current?.injectJavaScript(MODEL_FAILED_SCRIPT);
      });
  }, [modelAsset]);

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      let msg: { type?: string; key?: unknown } | null = null;
      try {
        msg = JSON.parse(e.nativeEvent.data) as { type?: string; key?: unknown };
      } catch {
        return;
      }
      if (msg?.type === 'want-model') {
        sendModel();
      } else if (msg?.type === 'model-failed') {
        if (__DEV__) console.warn('[showroom] real car model not shown, drawn car instead', msg);
      } else if (msg?.type === 'ready') {
        setReady(true);
        onReady();
      } else if (msg?.type === 'error') {
        onError();
      } else if (msg?.type === 'pick' && typeof msg.key === 'string' && SLOT_KEY.test(msg.key)) {
        onPick(msg.key);
      } else if (msg?.type === 'tour-end') {
        onTourEnd();
      }
    },
    [onReady, onError, onPick, onTourEnd, sendModel],
  );

  const onCrash = useCallback(() => {
    setReady(false);
    // One rebuild is a blip; a second crash means this phone cannot hold the scene.
    if (page.n >= 1) {
      onError();
      return;
    }
    setPage({ n: page.n + 1, html: showroomHtml({ car, model: modelAsset != null, parts, looks, paint, wheels, accent: colors.green, still, insetTop, insetBottom }) });
  }, [car, modelAsset, page.n, parts, looks, paint, wheels, still, insetTop, insetBottom, onError]);

  return (
    <View style={s.fill}>
      <WebView
        key={page.n}
        ref={web}
        source={{ html: page.html }}
        originWhitelist={ORIGINS}
        // Only the inline page itself; never follow a link out of it.
        onShouldStartLoadWithRequest={(req) => req.url.startsWith('about:')}
        javaScriptEnabled
        domStorageEnabled={false}
        onMessage={onMessage}
        onError={onError}
        onContentProcessDidTerminate={onCrash}
        onRenderProcessGone={onCrash}
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        cacheEnabled={false}
        allowsLinkPreview={false}
        setSupportMultipleWindows={false}
        androidLayerType="hardware"
        style={s.web}
        containerStyle={s.fill}
        accessibilityLabel="3D view of the car. Drag to turn it."
      />
    </View>
  );
}

export default memo(Showroom3D);

const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: STAGE_BG },
  web: { flex: 1, backgroundColor: STAGE_BG },
});
