/**
 * Installer map, web build: the same page as the native WebView, in a sandboxed
 * iframe. Messages come back through window.postMessage; only ones from this
 * iframe are read.
 */
import { createElement, forwardRef, memo, useEffect, useImperativeHandle, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { colors, isDark } from '../theme';
import { mapHtml } from './mapHtml';
import type { InstallerMapHandle, InstallerMapProps } from './InstallerMap';

const InstallerMap = forwardRef<InstallerMapHandle, InstallerMapProps>(function InstallerMap({ points, single, onPick, center = null }, ref) {
  const frame = useRef<HTMLIFrameElement | null>(null);
  const key = points.map((p) => p.slug).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const html = useMemo(() => mapHtml(points, { green: colors.green, dark: isDark, single }), [key, single]);
  const pick = useRef(onPick);
  pick.current = onPick;

  const post = (m: unknown) => frame.current?.contentWindow?.postMessage(JSON.stringify(m), '*');
  const placeCenter = useRef((_whenNone: boolean) => {});
  placeCenter.current = (whenNone) => {
    if (center) post({ type: 'me', lat: center.lat, lng: center.lng });
    else if (whenNone) post({ type: 'nome' });
  };
  useEffect(() => placeCenter.current(true), [center?.lat, center?.lng]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || typeof e.data !== 'string') return;
      try {
        const m = JSON.parse(e.data) as { type?: string; slug?: unknown };
        if (m.type === 'ready') placeCenter.current(false);
        if (m.type === 'pick' && typeof m.slug === 'string') pick.current?.(m.slug);
      } catch {
        // ignore
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useImperativeHandle(ref, () => ({
    focus: (slug) => post({ type: 'focus', slug }),
    clear: () => post({ type: 'clear' }),
  }));

  return (
    <View style={s.fill}>
      {createElement('iframe', {
        ref: frame,
        srcDoc: html,
        title: 'Map of Autobacs installers',
        sandbox: 'allow-scripts',
        style: { border: 0, width: '100%', height: '100%' },
      })}
    </View>
  );
});

export default memo(InstallerMap);

const s = StyleSheet.create({ fill: { flex: 1, backgroundColor: colors.card, overflow: 'hidden' } });
