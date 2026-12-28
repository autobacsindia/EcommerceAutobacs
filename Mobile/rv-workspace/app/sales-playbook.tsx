/**
 * Sales playbook (RV web /team/sales-playbook, #957) — how GTM talks to
 * customers and closes a sale. The same words as the website
 * (src/lib/salesPlaybook.ts is a copy), no customer data. Only the daily targets
 * and the points rules are read live (src/sales/PlaybookLive.tsx). The three
 * golden rules sit on top; every section opens and closes so a seller can keep
 * it open beside a chat and jump straight to "Customer doubts".
 */
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { router, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import {
  AFTER_SALE, BUYERS, CONVERSATIONS, DOS_AND_DONTS, ETIQUETTE, EVIDENCE, EVIDENCE_NOTE, FACTS, FOLLOW_UP, GLOSSARY, GOLDEN_RULES, JOURNEY, NEVER_SAY,
  OBJECTIONS, PANEL_STEPS, PLAYBOOK_SECTIONS, QUESTIONS, type FollowUpStep,
} from '../src/lib/salesPlaybook';
import { useAccess } from '../src/auth/session';
import { playbookLinks } from '../src/lib/playbook';
import { DailyTargets, PointsRules } from '../src/sales/PlaybookLive';
import { colors, radius, spacing } from '../src/theme';
import { Button, Card, Screen, T } from '../src/ui';
import { haptic } from '../src/ui/haptics';
import { Pressable } from '../src/ui/selectable';

const INTRO: Record<string, string> = {
  journey: 'Every sale follows the same six steps. Do them in order — do not jump to the price.',
  panel: 'The same sale, step by step in the panel. The buttons open the same page in this app. “Quotes to chase”, “Create quotation” on a lead and “Send review request” are on RV web only.',
  points: 'Read from the panel now, so these are always today’s rules.',
  questions: 'Ask these before you recommend anything. One question at a time.',
  dos: 'The same situation, done right and done wrong.',
  objections: 'A doubt is not a “no”. Pause, ask one question to understand it, then answer. (A doubt like this is called an “objection”.)',
  conversations: 'Real situations from our business. Customer on the left, us on the right. Names are examples.',
  'follow-up': 'Most customers do not buy in the first chat. Follow up on these days, and always bring something useful. (“Follow-up” means contacting them again.)',
  buyers: 'A car owner and a workshop want different things. Find out which one you are talking to.',
  etiquette: 'Good manners on WhatsApp and on the phone. Customers remember how we made them feel.',
  facts: 'What we really offer. Use these words — and never promise more.',
  words: 'Sales words you will hear, in plain English.',
  evidence: 'This playbook is built on research, not opinion. Here is what the studies found.',
};

function Say({ children, label = 'You can say' }: { children: string; label?: string }) {
  return (
    <View style={{ backgroundColor: colors.greenSoft, borderRadius: radius.md, padding: 10, gap: 2 }}>
      <T kind="caption" style={{ color: colors.green }}>{label.toUpperCase()}</T>
      <T kind="small" style={{ color: colors.ink }} selectable>“{children}”</T>
    </View>
  );
}

function Bullet({ children, icon = 'checkmark', tone = colors.green }: { children: ReactNode; icon?: 'checkmark' | 'close' | 'ellipse'; tone?: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Ionicons name={icon} size={icon === 'ellipse' ? 7 : 16} color={tone} style={{ marginTop: icon === 'ellipse' ? 7 : 2 }} />
      <T kind="small" style={{ flex: 1, color: colors.ink2 }}>{children}</T>
    </View>
  );
}

function Timeline({ steps }: { steps: FollowUpStep[] }) {
  return (
    <View style={{ gap: spacing.sm }}>
      {steps.map((s, i) => (
        <Card key={s.when} style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' }}>
              <T kind="caption" style={{ color: colors.green }}>{i + 1}</T>
            </View>
            <T kind="bodyBold">{s.when}</T>
          </View>
          <T kind="small">{s.what}</T>
          <Say label="Example">{s.example}</Say>
        </Card>
      ))}
    </View>
  );
}

function PanelSteps() {
  const access = useAccess();
  return (
    <>
      {PANEL_STEPS.map((step, i) => (
        <Card key={step.title} style={{ gap: 8 }}>
          <T kind="bodyBold">{i + 1}. {step.title}</T>
          {step.points.map((p) => <Bullet key={p} icon="ellipse">{p}</Bullet>)}
          {playbookLinks(step.links, access).map((l) => (
            <Button key={l.route} label={l.label} icon="arrow-forward-outline" onPress={() => router.push(l.route)} />
          ))}
        </Card>
      ))}
    </>
  );
}

function Body({ id }: { id: string }) {
  switch (id) {
    case 'journey':
      return <>{JOURNEY.map((step, i) => (
        <Card key={step.name} style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.green, alignItems: 'center', justifyContent: 'center' }}>
              <T kind="bodyBold" style={{ color: colors.white }}>{i + 1}</T>
            </View>
            <View style={{ flex: 1 }}>
              <T kind="h2">{step.name}</T>
              <T kind="caption">{step.goal}</T>
            </View>
          </View>
          {step.actions.map((a) => <Bullet key={a}>{a}</Bullet>)}
          <Say>{step.say}</Say>
        </Card>
      ))}</>;
    case 'panel':
      return <PanelSteps />;
    case 'points':
      return <><DailyTargets /><PointsRules /></>;
    case 'questions':
      return <>{QUESTIONS.map((q) => <Card key={q.ask} style={{ gap: 4 }}><T kind="bodyBold">“{q.ask}”</T><T kind="small">{q.why}</T></Card>)}</>;
    case 'dos':
      return <>{DOS_AND_DONTS.map((d) => (
        <Card key={d.do} style={{ gap: 8 }}>
          <Bullet>Do: {d.do}</Bullet>
          <Bullet icon="close" tone={colors.bad}>Don’t: {d.dont}</Bullet>
        </Card>
      ))}</>;
    case 'objections':
      return <>{OBJECTIONS.map((o) => (
        <Card key={o.says} style={{ gap: 6 }}>
          <T kind="bodyBold">“{o.says}”</T>
          <T kind="small"><T kind="small" style={{ fontWeight: '700' }}>Usually means: </T>{o.means}</T>
          {o.askFirst ? <Say label="Ask first">{o.askFirst}</Say> : null}
          <Say label="Then answer">{o.answer}</Say>
        </Card>
      ))}</>;
    case 'conversations':
      return <>{CONVERSATIONS.map((c) => (
        <Card key={c.id} style={{ gap: 8 }}>
          <T kind="bodyBold">{c.title}</T>
          <T kind="caption">{c.setting}</T>
          {c.lines.map((l, i) => (
            <View key={i} style={{ alignSelf: l.from === 'us' ? 'flex-end' : 'flex-start', maxWidth: '86%', backgroundColor: l.from === 'us' ? colors.greenSoft : colors.bg, borderRadius: 14, paddingVertical: 7, paddingHorizontal: 11 }}>
              <T kind="small" style={{ color: colors.ink }}>{l.text}</T>
            </View>
          ))}
          <View style={{ backgroundColor: colors.infoSoft, borderRadius: radius.md, padding: 10 }}>
            <T kind="small" style={{ color: colors.info }}>Lesson: {c.lesson}</T>
          </View>
        </Card>
      ))}</>;
    case 'follow-up':
      return (
        <>
          <T kind="label">Before the sale</T>
          <Timeline steps={FOLLOW_UP} />
          <T kind="label">After the sale</T>
          <Timeline steps={AFTER_SALE} />
        </>
      );
    case 'buyers':
      return <>{BUYERS.map((b) => (
        <Card key={b.name} style={{ gap: 6 }}>
          <T kind="h2">{b.name}</T>
          <T kind="caption">{b.who}</T>
          <T kind="label">What they care about</T>
          {b.cares.map((x) => <Bullet key={x} icon="ellipse">{x}</Bullet>)}
          <T kind="label">How to sell to them</T>
          {b.how.map((x) => <Bullet key={x}>{x}</Bullet>)}
        </Card>
      ))}</>;
    case 'etiquette':
      return <>{ETIQUETTE.map((g) => (
        <Card key={g.title} style={{ gap: 6 }}>
          <T kind="bodyBold">{g.title}</T>
          {g.points.map((p) => <Bullet key={p}>{p}</Bullet>)}
        </Card>
      ))}</>;
    case 'facts':
      return (
        <>
          {FACTS.map((f) => <Card key={f.topic} style={{ gap: 4 }}><T kind="bodyBold">{f.topic}</T><T kind="small" selectable>{f.say}</T></Card>)}
          <Card style={{ gap: 6, backgroundColor: colors.badSoft }}>
            <T kind="bodyBold" style={{ color: colors.bad }}>Never say</T>
            {NEVER_SAY.map((n) => <Bullet key={n} icon="close" tone={colors.bad}>{n}</Bullet>)}
          </Card>
        </>
      );
    case 'words':
      return <Card style={{ gap: 8 }}>{GLOSSARY.map((g) => <View key={g.word}><T kind="bodyBold">{g.word}</T><T kind="small">{g.meaning}</T></View>)}</Card>;
    case 'evidence':
      return (
        <>
          {EVIDENCE.map((e) => <Card key={e.finding} style={{ gap: 4 }}><T kind="small" style={{ color: colors.ink }}>{e.finding}</T><T kind="caption">{e.source}</T></Card>)}
          <T kind="caption">{EVIDENCE_NOTE}</T>
        </>
      );
    default:
      return null;
  }
}

export default function SalesPlaybook() {
  const [open, setOpen] = useState<string | null>('journey');
  return (
    <Screen>
      <Stack.Screen options={{ title: 'Sales playbook' }} />
      <T kind="small">How we talk to customers and close a sale at Autobacs India. Read it once, then keep it open while you chat. Every line here is something we really do.</T>
      <View style={{ gap: spacing.sm }}>
        {GOLDEN_RULES.map((r, i) => (
          <Card key={r.title} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start', backgroundColor: colors.greenSoft }}>
            <Ionicons name={(['timer-outline', 'car-sport-outline', 'shield-checkmark-outline'] as const)[i] ?? 'sparkles-outline'} size={22} color={colors.green} />
            <View style={{ flex: 1, gap: 2 }}>
              <T kind="bodyBold">{r.title}</T>
              <T kind="small">{r.text}</T>
            </View>
          </Card>
        ))}
      </View>
      {PLAYBOOK_SECTIONS.map((s) => {
        const on = open === s.id;
        return (
          <View key={s.id} style={{ gap: spacing.sm }}>
            <Pressable
              onPress={() => { haptic.light(); setOpen(on ? null : s.id); }}
              accessibilityRole="button"
              accessibilityState={{ expanded: on }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.card, borderRadius: radius.lg, padding: 14 }}
            >
              <View style={{ flex: 1 }}>
                <T kind="bodyBold">{s.title}</T>
                {on ? null : <T kind="caption" numberOfLines={1}>{INTRO[s.id]}</T>}
              </View>
              <Ionicons name={on ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
            </Pressable>
            {on ? (
              <View style={{ gap: spacing.sm }}>
                <T kind="small">{INTRO[s.id]}</T>
                <Body id={s.id} />
              </View>
            ) : null}
          </View>
        );
      })}
    </Screen>
  );
}
