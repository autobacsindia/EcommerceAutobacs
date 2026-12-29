/** Choose one PDF or photo to send. The server checks the real file again. */
import { useState } from 'react';
import { errorMessage } from '../api';
import { Note } from '../calendar/ui';
import { checkPickedFile, type PickedFile } from '../lib/certificate';
import { Button, Row, T } from '../ui';
import { askFileSource, pickCertificate } from '../ui/pickCertificate';

export function FileField({ label, file, onChange, disabled }: { label: string; file: PickedFile | null; onChange: (f: PickedFile | null) => void; disabled?: boolean }) {
  const [problem, setProblem] = useState('');
  const choose = () => askFileSource(label, 'A PDF or a photo, up to 10 MB.', async (source) => {
    setProblem('');
    try {
      const f = await pickCertificate(source, 'photo');
      const bad = f ? checkPickedFile(f) : null;
      if (bad) setProblem(bad);
      else if (f) onChange(f);
    } catch (err) {
      setProblem(errorMessage(err));
    }
  });
  return (
    <>
      {file ? (
        <Row>
          <T kind="bodyBold" numberOfLines={1} style={{ flex: 1 }}>{file.name}</T>
          <Button label="Remove" variant="ghost" onPress={() => onChange(null)} disabled={disabled} />
        </Row>
      ) : null}
      <Button label={file ? 'Choose another file' : label} icon="attach-outline" onPress={choose} disabled={disabled} />
      {problem ? <Note tone="bad">{problem}</Note> : null}
    </>
  );
}
