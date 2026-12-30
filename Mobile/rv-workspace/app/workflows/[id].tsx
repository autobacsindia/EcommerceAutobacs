/**
 * One guide (RV web components/workflows/WorkflowGuide.tsx): numbered steps, each opening
 * to what to do, the choices and the rules. The words are RV web's, so they name RV web's
 * buttons; a step's page opens here when this person has it in the app.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAccess, useMe } from '../../src/auth/session';
import { useFeatureFlags } from '../../src/featureFlags';
import { openTeamChat } from '../../src/lib/chatLink';
import { panelScreen } from '../../src/lib/panelLinks';
import { myWorkflows, wordParts } from '../../src/lib/workflowList';
import type { NoteKind, Step } from '../../src/lib/workflows/types';
import { DailyTargets, PointsRules } from '../../src/sales/PlaybookLive';
import { colors, radius, spacing } from '../../src/theme';
import { Button, Card, Screen, T } from '../../src/ui';
import { Empty } from '../../src/ui/kit';
import { Pressable } from '../../src/ui/selectable';
import { WORKFLOW_ICONS } from '../../src/workflows/icons';

const NOTE: Record<NoteKind, { label: string; bg: () => string }> = {
  rule: { label: 'Rule', bg: () => colors.warnSoft },
  approval: { label: 'Approval', bg: () => colors.infoSoft },
  time: { label: 'Time limit', bg: () => colors.badSoft },
  stop: { label: 'Not allowed', bg: () => colors.bg },
  tip: { label: 'Tip', bg: () => colors.greenSoft },
};

/** The on-screen words stand out, as on RV web. */
function Words({ children }: { children: string }) {
  return <>{wordParts(children).map((p, i) => (p.button ? <T key={i} kind="small" style={{ fontWeight: '700', color: colors.ink }}>{p.text}</T> : p.text))}</>;
}

function OpenPage({ link }: { link: NonNullable<Step['link']> }) {
  const access = useAccess();
  const me = useMe();
  if (link.href === '/team/chat') return <Button label={`Open ${link.label}`} icon="chatbubble-ellipses-outline" onPress={() => void openTeamChat()} />;
  const href = panelScreen(link.href, access, me);
  if (href) return <Button label={href === '/' ? 'Open Home' : `Open ${link.label}`} icon="open-outline" onPress={() => router.push(href)} />;
  return <T kind="caption">{link.label} is on RV web{link.href.startsWith('/hr') ? ', in the HR panel' : ''}.</T>;
}

function StepBody({ step }: { step: Step }) {
  return (
    <View style={{ gap: spacing.sm }}>
      {step.do.map((line, i) => <T key={line} kind="small">{i + 1}. <Words>{line}</Words></T>)}
      {step.choices ? (
        <View style={{ gap: spacing.sm }}>
          <T kind="label">It depends</T>
          {step.choices.map((c) => (
            <View key={c.when} style={{ backgroundColor: colors.bg, borderRadius: radius.md, padding: 10, gap: 4 }}>
              <T kind="small" style={{ fontWeight: '700', color: colors.ink }}><Words>{c.when}</Words></T>
              <T kind="small"><Words>{c.then}</Words></T>
            </View>
          ))}
        </View>
      ) : null}
      {step.screen ? (
        <T kind="caption">On the screen “{step.screen.title}” you see: {step.screen.items.map((x) => (x.startsWith('*') ? `${x.slice(1)} (press this)` : x)).join(', ')}.</T>
      ) : null}
      {step.live === 'targets' ? <DailyTargets /> : null}
      {step.live === 'points' ? <PointsRules /> : null}
      {(step.notes ?? []).map((n) => (
        <View key={n.text} style={{ backgroundColor: NOTE[n.kind].bg(), borderRadius: radius.md, padding: 10 }}>
          <T kind="small"><T kind="small" style={{ fontWeight: '700', color: colors.ink }}>{NOTE[n.kind].label}. </T><Words>{n.text}</Words></T>
        </View>
      ))}
      {step.link ? <OpenPage link={step.link} /> : null}
    </View>
  );
}

export default function WorkflowGuide() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const me = useMe();
  const access = useAccess();
  const flags = useFeatureFlags();
  const [open, setOpen] = useState(0);
  const w = myWorkflows(me, access, flags).find((x) => x.id === id);
  if (!w) return <Screen><Empty icon="book-outline" title="This guide is not here" hint="It may be for another team, or its feature is switched off." /></Screen>;
  return (
    <Screen>
      <Stack.Screen options={{ title: w.title }} />
      <T kind="small">{w.summary} Press a step to see how.</T>
      <T kind="caption">These guides are written for RV web. On the phone, a button can have another name or place.</T>
      {w.steps.map((s, i) => (
        <Card key={s.title} style={{ gap: spacing.sm }}>
          <Pressable onPress={() => setOpen(open === i ? -1 : i)} accessibilityRole="button" accessibilityState={{ expanded: open === i }} accessibilityLabel={`Step ${i + 1} of ${w.steps.length}: ${s.title}`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44 }}>
            <Ionicons name={WORKFLOW_ICONS[s.icon]} size={22} color={colors.green} />
            <View style={{ flex: 1 }}>
              <T kind="caption">Step {i + 1} of {w.steps.length}{s.by ? ` · ${s.by} does this` : ''}</T>
              <T kind="bodyBold">{s.title}</T>
            </View>
            <Ionicons name={open === i ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
          </Pressable>
          {open === i ? <StepBody step={s} /> : null}
        </Card>
      ))}
    </Screen>
  );
}
