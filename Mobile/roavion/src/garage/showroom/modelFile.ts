/**
 * Read a bundled .glb for the showroom, as base64 for injecting into the WebView.
 * (A WebView page cannot read the app's own files, so the bytes are handed in.)
 * Web previews use modelFile.web.ts.
 */
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { readFreshly } from './retry';

/** Waits between tries: a dropped read is tried twice more before the drawn car is shown. */
const RETRY_MS = [600, 1500] as const;

export async function readModelBase64(asset: number): Promise<string> {
  // A failed download is not cached by expo-asset, and a failed read marks the
  // file for download again (readFreshly), so every try can recover.
  return readFreshly(Asset.fromModule(asset), (uri) => new File(uri).base64(), RETRY_MS);
}
