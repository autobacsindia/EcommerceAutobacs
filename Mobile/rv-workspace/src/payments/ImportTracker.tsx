/** Where an overseas purchase is: its stages, history and papers, with Move, Edit details and Correct when the server allows (RV web ImportShipment). */
import { useState } from 'react';
import { View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, importsApi, type Frame } from '../api';
import { correctable, IMPORT_MODES, importFile, moveFields, needsMode, stageLabel, type ImportDetails, type ImportMode, type ImportShipment, type ImportStage } from '../api/imports';
import { formatWhen } from '../lib/dates';
import { Choice } from '../returns/ReturnForms';
import { spacing } from '../theme';
import { Button, Chip, ErrorState, Field, T } from '../ui';
import { AttachmentStrip } from '../ui/Attachments';
import { DetailSkeleton, Section } from '../ui/kit';
import { showToast } from '../ui/toast';
import { IMPORTS_KEY } from '../work/keys';
import { FileLinks } from './FileLinks';
import { KV, Problem } from './parts';
import { useMoneySend } from './useMoneySend';

const MODES = [{ value: '', label: 'Not known yet' }, ...IMPORT_MODES] as const;
const DESTINATION: Record<string, string> = { storage: 'To our storage', customer: 'Straight to the customer' };
const SOURCE: Record<string, string> = { correction: 'Corrected', order: 'From the order’s parcel', details: 'Details changed', start: 'Started tracking' };

/** After any change: the tracker, the list, and the payment that shows its stage. */
function useImportSaved() {
  const qc = useQueryClient();
  return () => Promise.all([IMPORTS_KEY, ['payment-request']].map((queryKey) => qc.invalidateQueries({ queryKey })));
}

function DetailsFields({ d, onChange }: { d: ImportDetails; onChange: (d: ImportDetails) => void }) {
  return (
    <>
      <Choice<ImportMode> value={d.mode} onChange={(mode) => onChange({ ...d, mode })} options={MODES} />
      <Field label="AWB, BL or tracking number" value={d.trackingNumber} onChangeText={(trackingNumber) => onChange({ ...d, trackingNumber })} autoCorrect={false} maxLength={80} />
      <Field label="Carrier (DHL, Maersk…)" value={d.carrier} onChangeText={(carrier) => onChange({ ...d, carrier })} autoCorrect={false} maxLength={80} />
    </>
  );
}

export function StartImport({ requestId }: { requestId: string }) {
  const saved = useImportSaved();
  const [d, setD] = useState<ImportDetails | null>(null);
  const send = useMoneySend({ send: (v: ImportDetails) => importsApi.start(requestId, v), onSaved: async () => { await saved(); setD(null); } });
  if (!d) return <Button label="Track as import" icon="airplane-outline" onPress={() => setD({ mode: '', trackingNumber: '', carrier: '' })} />;
  return (
    <Section title="Track this purchase as an import">
      <T kind="caption">It starts at “Purchased from supplier”. The rest can be added later.</T>
      <DetailsFields d={d} onChange={setD} />
      <Problem text={send.error} />
      <Button label="Start tracking" variant="primary" loading={send.busy} onPress={() => send.submit(d)} />
      <Button label="Back" variant="ghost" disabled={send.busy} onPress={() => setD(null)} />
    </Section>
  );
}

function MoveForm({ s, onRefused }: { s: ImportShipment; onRefused: () => unknown }) {
  const saved = useImportSaved();
  const [stage, setStage] = useState<ImportStage | ''>('');
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<ImportMode>('');
  const [file, setFile] = useState<Frame[]>([]);
  const send = useMoneySend({
    send: (to: ImportStage) => importsApi.move(s.id, moveFields(s, to, note, mode), file),
    onSaved: async (next) => { await saved(); showToast({ text: `${next.number}: ${next.stageLabel}.`, icon: 'checkmark-circle-outline', tone: 'ok' }); }, onRefused,
  });
  const asks = needsMode(s, stage);
  return (
    <Section title="Move to">
      <Choice<ImportStage | ''> value={stage} onChange={setStage} options={s.nextStages.map((x) => ({ value: x, label: x === 'dispatched' && s.stage === 'customs' && !s.destination ? 'Dispatched to customer' : stageLabel(x) }))} />
      {s.followsOrder ? <T kind="caption">Dispatched and Delivered follow this order’s parcel. Ship it from the order as usual.</T> : null}
      {stage ? (
        <>
          {asks ? <Choice<ImportMode> value={mode} onChange={setMode} options={IMPORT_MODES} /> : null}
          <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={1000} />
          <AttachmentStrip label="A paper (customs, AWB or BL), optional" files={file} onChange={setFile} max={1} />
          <Button label={`Mark “${stageLabel(stage)}”`} variant="primary" loading={send.busy} disabled={asks && !mode} onPress={() => send.submit(stage)} />
        </>
      ) : null}
      <Problem text={send.error} />
    </Section>
  );
}

function DetailsForm({ s, onDone, onRefused }: { s: ImportShipment; onDone: () => void; onRefused: () => unknown }) {
  const saved = useImportSaved();
  const [d, setD] = useState<ImportDetails>({ mode: s.mode, trackingNumber: s.trackingNumber, carrier: s.carrier });
  const send = useMoneySend({ send: (v: ImportDetails) => importsApi.update(s, v), onSaved: async () => { await saved(); onDone(); }, onRefused });
  return <><DetailsFields d={d} onChange={setD} /><Problem text={send.error} /><Button label="Save" variant="primary" loading={send.busy} onPress={() => send.submit(d)} /><Button label="Back" variant="ghost" disabled={send.busy} onPress={onDone} /></>;
}

function CorrectForm({ s, onDone, onRefused }: { s: ImportShipment; onDone: () => void; onRefused: () => unknown }) {
  const saved = useImportSaved();
  const [stage, setStage] = useState<ImportStage | ''>('');
  const [reason, setReason] = useState('');
  const send = useMoneySend({ send: (to: ImportStage) => importsApi.correct(s, to, reason), onSaved: async () => { await saved(); onDone(); }, onRefused });
  return (
    <>
      <T kind="small">Choose the right stage. It is kept in the history with your reason.</T>
      <Choice<ImportStage | ''> value={stage} onChange={setStage} options={correctable(s)} />
      <Field label="Why?" value={reason} onChangeText={setReason} maxLength={1000} />
      <Problem text={send.error} />
      <Button label="Correct the stage" variant="primary" loading={send.busy} disabled={!stage || reason.trim().length < 3} onPress={() => { if (stage) send.submit(stage); }} />
      <Button label="Back" variant="ghost" disabled={send.busy} onPress={onDone} />
    </>
  );
}

export function ImportTracker({ id }: { id: string }) {
  const q = useQuery({ queryKey: [...IMPORTS_KEY, 'one', id], queryFn: () => importsApi.get(id) });
  const [mode, setMode] = useState<null | 'details' | 'correct'>(null);
  const s = q.data;
  if (!s) return q.error ? <ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /> : <DetailSkeleton />;
  const props = { s, onDone: () => setMode(null), onRefused: () => q.refetch() };
  return (
    <>
      <Section title="Import shipment">
        <View style={{ flexDirection: 'row' }}><Chip label={s.stageLabel} tone={s.stage === 'customs' ? 'warn' : s.stage === 'delivered' || s.stage === 'in_storage' ? 'ok' : 'info'} /></View>
        <KV k="By" v={IMPORT_MODES.find((m) => m.value === s.mode)?.label ?? 'Air or sea not set'} />
        <KV k="Tracking" v={s.trackingNumber} />
        <KV k="Carrier" v={s.carrier} />
        <KV k="Going" v={DESTINATION[s.destination]} />
        <KV k="Since" v={formatWhen(s.stageAt)} />
        {mode === 'details' ? <DetailsForm key={s.rev} {...props} /> : mode === 'correct' ? <CorrectForm {...props} /> : (
          <>
            {s.can.update ? <Button label="Edit details" icon="create-outline" onPress={() => setMode('details')} /> : null}
            {s.can.correct ? <Button label="Correct the stage" onPress={() => setMode('correct')} /> : null}
          </>
        )}
      </Section>
      {s.nextStages.length && !mode ? <MoveForm key={`${s.id}:${s.rev}`} s={s} onRefused={() => q.refetch()} /> : null}
      {s.history.length ? (
        <Section title="Import history">
          {[...s.history].reverse().map((h) => (
            <View key={h.id} style={{ gap: spacing.xs }}>
              <T kind="bodyBold">{h.source === 'details' ? 'Details' : h.stageLabel}</T>
              <T kind="caption">{[SOURCE[h.source] && `${SOURCE[h.source]}${h.source === 'correction' && h.from ? ` from ${stageLabel(h.from)}` : ''}`, formatWhen(h.at), h.byName].filter(Boolean).join(' · ')}</T>
              {h.note ? <T kind="small">{h.note}</T> : null}
              {h.file ? <FileLinks files={[{ id: h.file.id, path: importFile(s.id, h.file.id), label: 'Paper', name: h.file.name, contentType: h.file.contentType }]} /> : null}
            </View>
          ))}
        </Section>
      ) : null}
    </>
  );
}
