/**
 * A medical certificate on a leave request. HR and admin open it the same way as every
 * other HR document: the server checks who is asking and gives a link that lasts five
 * minutes. Nothing is kept on the phone and nothing is logged.
 */
import { useState } from 'react';
import { Linking } from 'react-native';
import { api, errorMessage, type LeaveRequest } from '../api';
import { certificateState } from '../lib/certificate';
import { colors } from '../theme';
import { Button, Chip, T } from './index';

export function CertificateLink({ request, canOpen }: { request: Pick<LeaveRequest, 'status' | 'certificate' | 'documentRequired'>; canOpen: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = certificateState(request);
  if (state === 'none') return null;
  if (state === 'needed') {
    return (
      <>
        <Chip label="Medical certificate needed" tone="warn" />
        <T kind="small">Not sent yet. It can be approved once the employee adds it in the app.</T>
      </>
    );
  }
  if (!canOpen) return <T kind="small">Medical certificate added. HR checks it.</T>;
  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api.documentUrl(request.certificate!.documentId);
      await Linking.openURL(url);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button label="View medical certificate" icon="document-attach-outline" onPress={() => void open()} loading={busy} />
      {error ? <T kind="small" style={{ color: colors.bad }}>{error}</T> : null}
    </>
  );
}
