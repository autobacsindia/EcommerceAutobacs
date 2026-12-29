/**
 * Help (RV web: /team/help) — every team: how to use the panel. The same
 * questions and answers as RV web (src/lib/teamFaq.ts), nothing fetched. Tap a
 * question to open it; the buttons go to the app screen that does the thing,
 * and appear only when this person's menu has that screen.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAccess, useMe } from '../src/auth/session';
import { openTeamChat } from '../src/lib/chatLink';
import { helpTarget } from '../src/lib/help';
import { canChangeOwnPassword } from '../src/lib/people';
import { TEAM_HELP, type TeamHelpItem } from '../src/lib/teamFaq';
import { Choice } from '../src/returns/ReturnForms';
import { colors, spacing } from '../src/theme';
import { Button, Card, Screen, T } from '../src/ui';
import { Pressable } from '../src/ui/selectable';

function Item({ item, last }: { item: TeamHelpItem; last: boolean }) {
  const me = useMe();
  const access = useAccess();
  const [open, setOpen] = useState(false);
  const links = (item.links ?? [])
    .map((l) => ({ ...l, target: helpTarget(l.href, access, { companyLogin: !canChangeOwnPassword(me) }) }))
    .filter((l) => l.target && l.target.kind !== 'web');
  return (
    <View style={{ borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.line, paddingVertical: spacing.sm, gap: spacing.sm }}>
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <T kind="bodyBold" style={{ flex: 1 }}>{item.question}</T>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
      </Pressable>
      {open ? (
        <>
          {Array.isArray(item.answer) ? item.answer.map((line) => <T key={line}>• {line}</T>) : <T>{item.answer}</T>}
          {links.map((l) => (
            <Button key={l.href} label={l.label} icon="arrow-forward-outline"
              onPress={() => (l.target?.kind === 'chat' ? void openTeamChat() : l.target?.kind === 'screen' ? router.push(l.target.route) : undefined)} />
          ))}
        </>
      ) : null}
    </View>
  );
}

export default function Help() {
  const [section, setSection] = useState('');
  const shown = TEAM_HELP.filter((s) => !section || s.id === section);
  return (
    <Screen>
      <T kind="small">How to use the panel. Tap a question to see the answer; the buttons take you to the right screen. The answers describe RV web; a few pages they mention are only there.</T>
      <Choice value={section} onChange={setSection} options={[{ value: '', label: 'All' }, ...TEAM_HELP.map((s) => ({ value: s.id, label: s.title }))]} />
      {shown.map((s) => (
        <View key={s.id} style={{ gap: spacing.xs }}>
          <T kind="label">{s.title} · For: {s.forWho}</T>
          <Card style={{ paddingVertical: 4 }}>
            {s.items.map((item, i) => <Item key={item.question} item={item} last={i === s.items.length - 1} />)}
          </Card>
        </View>
      ))}
      <Card style={{ gap: spacing.sm }}>
        <T kind="small">Still stuck? Ask in Team chat — your team head or the admin will help.</T>
        <Button label="Open Team chat" icon="chatbubbles-outline" onPress={() => void openTeamChat()} />
      </Card>
    </Screen>
  );
}
