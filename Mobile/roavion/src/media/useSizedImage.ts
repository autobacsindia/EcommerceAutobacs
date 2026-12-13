/**
 * `useSizedImage(uri, points)` → props for expo-image: the right-sized copy for
 * a slot `points` wide on this screen, and an `onError` that swaps to the
 * original once if that copy is missing (a correct-but-larger photo beats a
 * broken one). Cache stays memory + disk, keyed by the sized URL.
 */
import { useCallback, useMemo, useState } from 'react';
import { PixelRatio } from 'react-native';
import { sizedImageUrl } from './imageUrl';

export function useSizedImage(uri: string | null | undefined, points: number) {
  // Remember WHICH photo failed, so a recycled cell showing a new photo gets a
  // fresh chance at its sized copy without an effect resetting state.
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const sized = useMemo(() => sizedImageUrl(uri, points * PixelRatio.get()), [uri, points]);
  const failed = !!uri && failedFor === uri;
  const src = failed || !sized ? uri ?? '' : sized;
  const onError = useCallback(() => {
    if (uri && sized && sized !== uri) setFailedFor(uri);
  }, [sized, uri]);
  return { source: src ? { uri: src } : undefined, onError };
}
