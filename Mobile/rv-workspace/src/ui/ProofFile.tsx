/** A payment screenshot, whole (never cropped), or a button that opens the PDF. Fetched with the app's login. */
import { useState } from 'react';
import { deskApi, errorMessage } from '../api';
import { openPdf } from '../lib/openPdf';
import { AuthImage } from '../tasks/AuthImage';
import { colors } from '../theme';
import { Button, T } from './index';

export function ProofFile({ url, file }: { url: string; file: { id: string; contentType?: string; name?: string } }) {
  const [error, setError] = useState('');
  const pdf = file.contentType === 'application/pdf' || /\.pdf$/i.test(file.name ?? '');
  if (!pdf) return <AuthImage url={url} fit="contain" failedText="The screenshot did not load. Close it and try again, or open it on RV web." style={{ width: '100%', height: 560 }} />;
  const open = () => {
    setError('');
    deskApi.downloadFile(url, `transfer-${file.id}.pdf`).then((uri) => openPdf(uri, 'Payment screenshot')).catch((e: unknown) => setError(errorMessage(e)));
  };
  return (
    <>
      <Button label="Payment screenshot (PDF)" icon="attach-outline" onPress={open} />
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </>
  );
}
