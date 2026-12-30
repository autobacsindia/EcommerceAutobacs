/**
 * A supplier's temporary password, shown ONCE (RV web CredentialsCard). The server
 * cannot show it again and sends nothing itself: staff open WhatsApp, email or the
 * share sheet with the message filled in and press send there. The value comes in as a
 * prop from screen state and goes when the card closes; it is never logged or stored.
 */
import { useState } from 'react';
import { Linking, Share, View } from 'react-native';
import type { LoginCredentials } from '../api';
import { whatsappNumber } from '../lib/format';
import { loginMessage } from '../lib/partners';
import { onTrip } from '../settings/lockRules';
import { colors, spacing } from '../theme';
import { Button, Card, T } from '../ui';

export function CredentialsCard({ result, heading, onClose }: { result: LoginCredentials; heading: string; onClose: () => void }) {
  const [problem, setProblem] = useState('');
  const wa = whatsappNumber(result.account.phone);
  const message = encodeURIComponent(loginMessage(result));
  // The error itself is dropped: it can carry the address, and the address carries the password.
  const go = (open: () => Promise<unknown>, app: string) => {
    setProblem('');
    open().catch(() => setProblem(`${app} could not be opened. Read the details to the supplier instead.`));
  };
  return (
    <Card style={{ gap: spacing.sm }}>
      <T kind="bodyBold">{heading}: {result.account.companyName}</T>
      <T kind="small">Email</T>
      <T selectable>{result.credentials.email}</T>
      <T kind="small">Temporary password</T>
      <T kind="h2" selectable>{result.credentials.temporaryPassword}</T>
      <T kind="caption">This password is shown only now. If it is lost, use “Reset password”. The supplier must choose their own password when they first sign in.</T>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {wa ? <Button label="Send on WhatsApp" icon="logo-whatsapp" style={{ flexGrow: 1 }} onPress={() => go(() => Linking.openURL(`https://wa.me/${wa}?text=${message}`), 'WhatsApp')} /> : null}
        <Button label="Send by email" icon="mail-outline" style={{ flexGrow: 1 }}
          onPress={() => go(() => Linking.openURL(`mailto:${encodeURIComponent(result.credentials.email)}?subject=${encodeURIComponent('Your RV Partner app login')}&body=${message}`), 'Email')} />
        <Button label="Share" icon="share-outline" style={{ flexGrow: 1 }} onPress={() => go(() => onTrip(() => Share.share({ message: loginMessage(result) })), 'Sharing')} />
      </View>
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      <Button label="Done, I have sent it" variant="ghost" onPress={onClose} />
    </Card>
  );
}
