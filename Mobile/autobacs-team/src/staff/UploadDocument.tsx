/** HR adds a file to someone's private documents. It goes only to our own server, over the app's signed-in route. */
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { errorMessage, staffAdminApi } from '../api';
import { OptionField } from '../calendar/OptionField';
import { Note } from '../calendar/ui';
import type { PickedFile } from '../lib/certificate';
import { spacing } from '../theme';
import { Button, Card, Field, Row, T } from '../ui';
import { DOCUMENT_KINDS } from '../ui/DocumentList';
import { FileField } from './FileField';
import { unsureText } from './notices';

const KINDS = Object.entries(DOCUMENT_KINDS).map(([value, label]) => ({ value, label }));

export function UploadDocument({ employeeId }: { employeeId: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('offer_letter');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<PickedFile | null>(null);
  const [problem, setProblem] = useState('');
  const qc = useQueryClient();
  const close = () => { setOpen(false); setFile(null); setNote(''); setProblem(''); };
  const refresh = () => void qc.invalidateQueries({ queryKey: ['documents', employeeId] });
  const m = useMutation({
    meta: { haptic: true },
    mutationFn: (f: PickedFile) => staffAdminApi.uploadDocument(employeeId, kind, note.trim(), f),
    onSuccess: () => { refresh(); close(); },
    onError: (err) => { refresh(); setProblem(unsureText(err, 'the list below') ?? errorMessage(err)); },
  });
  if (!open) return <Button label="Add a document" icon="add" onPress={() => setOpen(true)} />;
  return (
    <Card style={{ gap: spacing.md }}>
      <T kind="label">Add a document</T>
      <OptionField label="What is it" value={kind} options={KINDS} onChange={setKind} />
      <FileField label="Choose the file" file={file} onChange={(f) => { setFile(f); setProblem(''); }} disabled={m.isPending} />
      <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={300} />
      {problem ? <Note tone="bad">{problem}</Note> : null}
      <Row>
        <Button label="Cancel" onPress={close} disabled={m.isPending} style={{ flex: 1 }} />
        <Button label="Upload" variant="primary" loading={m.isPending} onPress={() => { if (!file) setProblem('Choose a file.'); else if (!m.isPending) { setProblem(''); m.mutate(file); } }} style={{ flex: 1.4 }} />
      </Row>
    </Card>
  );
}
