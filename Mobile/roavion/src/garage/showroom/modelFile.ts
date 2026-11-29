/**
 * Read a bundled .glb for the showroom, as base64 for injecting into the WebView.
 * (A WebView page cannot read the app's own files, so the bytes are handed in.)
 * Web previews use modelFile.web.ts.
 */
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { withRetry } from './retry';

/** Waits between tries: a dropped read is tried twice more before the drawn car is shown. */
const RETRY_MS = [600, 1500] as const;

export async function readModelBase64(asset: number): Promise<string> {
  return withRetry(async () => {
    const a = Asset.fromModule(asset);
    // A failed download is not cached by expo-asset, so the next try fetches again.
    await a.downloadAsync();
    if (!a.localUri) throw new Error('model file not available on this phone');
    return new File(a.localUri).base64();
  }, RETRY_MS);
}
