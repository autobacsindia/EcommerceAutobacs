/** A record's saved papers: photos open in place, PDFs in the phone's viewer. Files come through the signed-in API, never a public link. */
import { useState } from 'react';
import { View } from 'react-native';
import { deskApi, errorMessage } from '../api';
import { openPdf } from '../lib/openPdf';
import { AuthImage } from '../tasks/AuthImage';
import { colors, spacing } from '../theme';
import { Button, T } from '../ui';

export type FileLink = { id: string; path: string; label: string; name: string; contentType?: string };

export function FileLinks({ files }: { files: FileLink[] }) {
  const [big, setBig] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const isPdf = (f: FileLink) => f.contentType === 'application/pdf';
  const photos = files.filter((f) => !isPdf(f));
  return (
    <>
      {files.filter(isPdf).map((f) => (
        <Button key={f.id} label={`${f.label} (PDF)`} icon="attach-outline" loading={opening === f.id} onPress={() => {
          setError(null);
          setOpening(f.id);
          deskApi.downloadFile(f.path, f.name).then((uri) => openPdf(uri, f.label)).catch((e: unknown) => setError(errorMessage(e))).finally(() => setOpening(null));
        }} />
      ))}
      {photos.length ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
          {photos.map((f) => (
            <View key={f.id} style={{ alignItems: 'center', gap: 4, width: 96 }}>
              <AuthImage url={f.path} onPress={() => setBig(big === f.path ? null : f.path)} />
              <T kind="caption" style={{ textAlign: 'center' }}>{f.label}</T>
            </View>
          ))}
        </View>
      ) : null}
      {big ? <AuthImage url={big} style={{ width: '100%', height: 420 }} onPress={() => setBig(null)} /> : null}
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </>
  );
}
