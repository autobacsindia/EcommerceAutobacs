/** Download a file with auth headers into the cache (job card PDF); returns its uri. */
import { File, Paths } from 'expo-file-system';

export async function downloadToCache(url: string, headers: Record<string, string>, fileName: string): Promise<string> {
  const dest = new File(Paths.cache, fileName);
  if (dest.exists) dest.delete();
  const out = await File.downloadFileAsync(url, dest, { headers });
  return out.uri;
}
