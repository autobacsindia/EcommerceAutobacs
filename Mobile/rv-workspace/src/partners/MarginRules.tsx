/**
 * Margin rules (RV web components/procurement/partners/MarginRules): the margin
 * price suggestions aim for, and the lowest margin we sell at without a reason.
 * One default; a category can have its own.
 *   GET /procurement/partners/margin-rules
 *   PUT /procurement/partners/margin-rules { categoryId: null | id, targetPct, floorPct }
 *   DELETE /procurement/partners/margin-rules/:categoryId
 *
 * MONEY PATH: a rule changes what the server suggests and where it asks for a
 * reason. The phone sends the percents exactly as typed and works out no price;
 * what is shown afterwards is the rule set the server sent back. Every save and
 * removal asks first. RV web sends no version here (a rule is a plain upsert).
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, partnersApi, type MarginRules as Rules } from '../api';
import { formatWhen } from '../lib/dates';
import { bpToPct, marginRuleProblem, pctText } from '../lib/partners';
import { PARTNERS_KEY } from '../work/keys';
import { colors } from '../theme';
import { Card, ErrorState, Field, T } from '../ui';
import { ConfirmButton } from '../ui/ConfirmButton';
import { ListSkeleton } from '../ui/kit';
import { showToast } from '../ui/toast';
import { CategoryPicker } from './CategoryPicker';

const KEY = [...PARTNERS_KEY, 'margin-rules'];

function RuleEditor({ title, targetBp, floorBp, by, busy, onSave, onRemove }: {
  title: string; targetBp: number; floorBp: number; by?: string; busy: boolean;
  onSave: (targetPct: string, floorPct: string) => void; onRemove?: () => void;
}) {
  const [t, setT] = useState(bpToPct(targetBp));
  const [f, setF] = useState(bpToPct(floorBp));
  const problem = marginRuleProblem(t, f);
  const changed = t !== bpToPct(targetBp) || f !== bpToPct(floorBp);
  return (
    <Card style={{ gap: 8 }}>
      <T kind="bodyBold">{title}</T>
      <T kind="small">Now: aim {pctText(targetBp)}, never below {pctText(floorBp)}</T>
      {by ? <T kind="caption">{by}</T> : null}
      <Field label="Target margin %" value={t} onChangeText={setT} keyboardType="decimal-pad" editable={!busy} maxLength={5} accessibilityLabel={`${title} target margin`} />
      <Field label="Lowest allowed %" value={f} onChangeText={setF} keyboardType="decimal-pad" editable={!busy} maxLength={5} accessibilityLabel={`${title} lowest margin`} />
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      <ConfirmButton
        label="Save" variant="primary" disabled={busy || !!problem || !changed} loading={busy} confirmLabel="Yes, save the rule"
        question={`Set “${title}” to aim ${t.trim()}% and never below ${f.trim()}%? Price suggestions and the below-floor warning use it straight away. Prices already on the website do not change.`}
        onConfirm={() => onSave(t, f)}
      />
      {onRemove ? (
        <ConfirmButton
          label="Use the default instead" disabled={busy} confirmLabel="Yes, use the default"
          question={`Remove the rule for “${title}”? It will use the default rule from now on.`}
          onConfirm={onRemove}
        />
      ) : null}
    </Card>
  );
}

function AddCategoryRule({ used, busy, onAdd }: { used: Set<string | null>; busy: boolean; onAdd: (categoryId: string, t: string, f: string) => void }) {
  const [cat, setCat] = useState('');
  const [t, setT] = useState('30');
  const [f, setF] = useState('10');
  const problem = marginRuleProblem(t, f);
  return (
    <Card style={{ gap: 8 }}>
      <T kind="bodyBold">Add a category rule</T>
      <CategoryPicker value={cat} onChange={setCat} exclude={used} disabled={busy} label="Category for a new rule" />
      <Field label="Target %" value={t} onChangeText={setT} keyboardType="decimal-pad" editable={!busy} maxLength={5} />
      <Field label="Lowest %" value={f} onChangeText={setF} keyboardType="decimal-pad" editable={!busy} maxLength={5} />
      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      <ConfirmButton
        label="Add category rule" disabled={busy || !cat || !!problem} loading={busy} confirmLabel="Yes, add the rule"
        question={`Give this category its own rule: aim ${t.trim()}%, never below ${f.trim()}%? Price suggestions for it use the rule straight away.`}
        onConfirm={() => { onAdd(cat, t, f); setCat(''); }}
      />
    </Card>
  );
}

export function MarginRules() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => partnersApi.marginRules() });
  // The server answers with the whole rule set: that is what is shown. A refusal re-reads.
  const settled = {
    onSuccess: (rules: Rules) => {
      qc.setQueryData(KEY, rules);
      void qc.invalidateQueries({ queryKey: PARTNERS_KEY });
      showToast({ text: 'Margin rule saved.', tone: 'ok', icon: 'checkmark-circle-outline' });
    },
    onError: () => { void qc.invalidateQueries({ queryKey: KEY }); },
  };
  const save = useMutation({ meta: { haptic: true }, mutationFn: partnersApi.setMarginRule, ...settled });
  const remove = useMutation({ meta: { haptic: true }, mutationFn: partnersApi.deleteMarginRule, ...settled });
  if (q.isPending) return <ListSkeleton rows={3} />;
  if (q.error || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} />;
  const rules = q.data;
  const def = rules.default ?? rules.builtIn;
  const busy = save.isPending || remove.isPending;
  const err = save.error || remove.error;
  const used = new Set(rules.categories.map((c) => c.categoryId));
  const by = (name?: string, at?: string | null) => (name ? `Set by ${name}${at ? ` · ${formatWhen(at)}` : ''}` : undefined);
  return (
    <>
      <T kind="caption">Margin = our profit ÷ the selling price without GST. A price below the lowest allowed margin needs a reason; below the supplier’s price is never allowed.</T>
      {err ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(err)}</T> : null}
      {/* Keyed on the server's figures: after a save the boxes start again from what it stored. */}
      <RuleEditor key={`default:${def.targetBp}:${def.floorBp}`} title="Default (every category without its own rule)" targetBp={def.targetBp} floorBp={def.floorBp}
        by={by(rules.default?.updatedByName, rules.default?.updatedAt)} busy={busy}
        onSave={(targetPct, floorPct) => save.mutate({ categoryId: null, targetPct, floorPct })} />
      <T kind="label">Category rules</T>
      {rules.categories.length === 0 ? <T kind="caption">None — every category uses the default.</T> : null}
      {rules.categories.map((c) => (
        <RuleEditor key={`${c.key}:${c.targetBp}:${c.floorBp}`} title={c.categoryName} targetBp={c.targetBp} floorBp={c.floorBp} by={by(c.updatedByName, c.updatedAt)} busy={busy}
          onSave={(targetPct, floorPct) => save.mutate({ categoryId: c.categoryId, targetPct, floorPct })}
          onRemove={c.categoryId ? () => remove.mutate(c.categoryId as string) : undefined} />
      ))}
      <AddCategoryRule used={used} busy={busy} onAdd={(categoryId, targetPct, floorPct) => save.mutate({ categoryId, targetPct, floorPct })} />
    </>
  );
}
