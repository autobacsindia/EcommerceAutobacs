/**
 * What the order's money actions share: sending once (sendOnce.ts), the last look
 * before money is recorded (amount, who gets it, how), and small pickers.
 */
import { useState } from 'react';
import { View } from 'react-native';
import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { colors, radius, spacing } from '../theme';
import type { PaidOutside } from '../api/orderMoney';
import { istDate } from '../lib/dates';
import { OFFLINE_REFUND_METHODS } from '../lib/money';
import { Button, Field, haptic, T } from '../ui';
import { DateField } from '../ui/DateField';
import { ReasonBox } from '../ui/kit';
import { Pressable } from '../ui/selectable';
import { showToast } from '../ui/toast';
import { createSendOnce, readRecords, sendText, type SendResult } from './sendOnce';

export type MoneyAction<A> = {
  busy: boolean;
  /** The last press had no clear answer and the record is still unread. */
  mustRead: boolean;
  /** What to show after a press that did not finish cleanly. */
  text: string;
  run: (arg: A) => Promise<SendResult<unknown>>;
  clear: () => void;
};

/**
 * One money action. `records` are read again after every error and refreshed after a
 * success; `also` (queues, Home, the other lists) are refreshed after both.
 */
export function useMoneyAction<A, R>({ send, records, also = [], done, onDone, onRefused }: {
  send: (arg: A) => Promise<R>;
  records: readonly QueryKey[];
  also?: readonly QueryKey[];
  /** The toast after the server confirmed it. */
  done: string | ((r: R) => string | { text: string; tone: 'ok' | 'bad' });
  onDone?: (r: R) => void;
  onRefused?: (e: unknown) => void;
}): MoneyAction<A> {
  const qc = useQueryClient();
  const [once] = useState(createSendOnce);
  const [busy, setBusy] = useState(false);
  const [mustRead, setMustRead] = useState(false);
  const [text, setText] = useState('');

  return {
    busy, mustRead, text,
    clear: () => { if (!once.mustRead()) setText(''); },
    async run(arg) {
      setBusy(true);
      const r = await once.send(() => send(arg), () => readRecords(qc, records));
      if (r.kind === 'busy') return r;
      setBusy(false);
      setMustRead(once.mustRead());
      setText(sendText(r));
      if (r.kind === 'done') {
        const said = typeof done === 'function' ? done(r.value) : done;
        const { text: words, tone } = typeof said === 'string' ? { text: said, tone: 'ok' as const } : said;
        haptic[tone === 'ok' ? 'success' : 'error']();
        showToast({ text: words, icon: tone === 'ok' ? 'checkmark-circle-outline' : 'alert-circle-outline', tone });
        onDone?.(r.value);
        for (const queryKey of records) void qc.invalidateQueries({ queryKey });
      } else if (r.kind !== 'read') {
        haptic.error();
      }
      if (r.kind === 'refused') onRefused?.(r.error);
      for (const queryKey of also) void qc.invalidateQueries({ queryKey });
      return r;
    },
  };
}

export function ActionText({ act }: { act: Pick<MoneyAction<never>, 'text'> }) {
  return act.text ? <T kind="small" style={{ color: colors.bad }}>{act.text}</T> : null;
}

export function Rows({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <>
      {rows.filter(([, v]) => v).map(([k, v]) => (
        <View key={k} style={{ flexDirection: 'row', gap: spacing.md }}>
          <T kind="small" style={{ width: 96 }}>{k}</T>
          <T kind="bodyBold" style={{ flex: 1 }}>{v}</T>
        </View>
      ))}
    </>
  );
}

export function Box({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <View style={{ borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 10, gap: spacing.sm }}>
      <T kind="bodyBold">{title}</T>
      {hint ? <T kind="small">{hint}</T> : null}
      {children}
    </View>
  );
}

/** Back + the action. After an unclear answer the action button only checks what was saved. */
export function Actions({ act, label, onPress, onBack, disabled, danger, backLabel = 'Back' }: {
  act: Pick<MoneyAction<never>, 'busy' | 'mustRead'>; label: string; onPress: () => void; onBack: () => void; disabled?: boolean; danger?: boolean; backLabel?: string;
}) {
  return (
    <View style={{ flexDirection: 'row', gap: spacing.sm }}>
      <Button label={backLabel} onPress={onBack} disabled={act.busy} style={{ flex: 1 }} />
      <Button
        label={act.mustRead ? 'Check first' : label}
        variant={danger ? 'danger' : 'primary'}
        onPress={onPress}
        disabled={disabled}
        loading={act.busy}
        style={{ flex: 1 }}
      />
    </View>
  );
}

/** The last look: the amount, who receives it and how, and what cannot be undone. */
export function ConfirmMoney({ title, rows, note, act, label, onConfirm, onBack, danger }: {
  title: string;
  rows: readonly (readonly [string, string])[];
  note?: string;
  act: MoneyAction<never>;
  label: string;
  onConfirm: () => void;
  onBack: () => void;
  danger?: boolean;
}) {
  return (
    <Box title={title}>
      <Rows rows={rows} />
      {note ? <T kind="small">{note}</T> : null}
      <ActionText act={act} />
      <Actions act={act} label={label} onPress={onConfirm} onBack={onBack} danger={danger} />
    </Box>
  );
}

/** An action that needs a reason in words (the server asks for at least five characters). */
export function ReasonAction({ act, label, confirmLabel, onBack }: { act: MoneyAction<string>; label: string; confirmLabel: string; onBack: () => void }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <ActionText act={act} />
      <ReasonBox label={label} confirmLabel={act.mustRead ? 'Check first' : confirmLabel} min={5} busy={act.busy} onCancel={onBack} onConfirm={(reason) => void act.run(reason)} />
    </View>
  );
}

export type Choice = { value: string; label: string; disabled?: boolean };
/** One of a short list, one tap each. */
export function Choices({ label, options, value, onChange }: { label?: string; options: readonly Choice[]; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ gap: 6 }}>
      {label ? <T kind="label">{label}</T> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              disabled={o.disabled}
              accessibilityRole="radio"
              accessibilityState={{ selected: on, disabled: o.disabled }}
              style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.lg, borderWidth: 1, borderColor: on ? colors.green : colors.line, backgroundColor: on ? colors.greenSoft : colors.card, opacity: o.disabled ? 0.5 : 1 }}
            >
              <T kind="label" style={{ color: on ? colors.green : colors.ink2 }}>{o.label}</T>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** How money that has already gone back was paid: method, reference, day. */
export function PaidOutsideFields({ value, onChange }: { value: PaidOutside; onChange: (v: PaidOutside) => void }) {
  return (
    <View style={{ gap: spacing.sm }}>
      <Choices label="How was it paid back?" options={OFFLINE_REFUND_METHODS} value={value.offlineMethod} onChange={(m) => onChange({ ...value, offlineMethod: m as PaidOutside['offlineMethod'] })} />
      <Field label="UTR, cheque or receipt number" value={value.reference} onChangeText={(reference) => onChange({ ...value, reference })} maxLength={120} autoCapitalize="characters" autoCorrect={false} />
      <DateField label="Day it was paid back" value={value.paidAt} onChange={(paidAt) => onChange({ ...value, paidAt })} max={istDate()} />
    </View>
  );
}
