/**
 * Read a bundled .glb for the showroom, as base64 for injecting into the WebView.
 * (A WebView page cannot read the app's own files, so the bytes are handed in.)
 * Web previews use modelFile.web.ts.
 */
import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import { firstOf, readAsset, withRetry } from './retry';

/** Waits between tries (ms): about 10 s of retrying before the drawn car is shown. */
const RETRY_MS = [800, 2000, 4000] as const;

/** Download with the app's own network stack and read it as base64. */
async function fetchBase64(uri: string): Promise<string> {
  const res = await fetch(uri);
  if (!res.ok) throw new Error(`model download failed: HTTP ${res.status}`);
  const blob = await res.blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('could not read the downloaded model'));
    reader.readAsDataURL(blob);
  });
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('downloaded model is not a data URL');
  return dataUrl.slice(comma + 1);
}

export async function readModelBase64(asset: number): Promise<string> {
  const a = Asset.fromModule(asset);
  // In a store build the file is inside the app and the first way always works.
  // In development it comes from the dev server over Wi-Fi, where expo-asset's own
  // downloader has given up on this 4.5 MB file; the app's fetch has not.
  const ways: (() => Promise<string>)[] = [() => readAsset(a, (uri) => new File(uri).base64())];
  if (/^https?:\/\//.test(a.uri)) ways.push(() => fetchBase64(a.uri));
  return withRetry(() => firstOf(ways), RETRY_MS);
}
