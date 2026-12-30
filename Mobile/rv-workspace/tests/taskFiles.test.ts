import { addTaskFiles, localName, storedName, taskFileType, uploadTimeout } from '../src/lib/taskFiles';

const MB = 1024 * 1024;
const f = (name: string, mimeType: string, size = 10) => ({ uri: `file:///${name}`, name, mimeType, size });

describe('files on tasks', () => {
  test('takes what the server takes, whatever the phone calls it', () => {
    expect(taskFileType(f('a.csv', 'application/vnd.ms-excel'))).toBe('text/csv');
    expect(taskFileType(f('a.pdf', 'application/octet-stream'))).toBe('application/pdf');
    expect(taskFileType(f('a.jpg', 'image/jpg'))).toBe('image/jpeg');
    expect(taskFileType(f('a.heic', 'image/heic'))).toBe('');
    expect(taskFileType(f('a.exe', 'application/octet-stream'))).toBe('');
  });
  test('says why a file was left out and keeps the good ones', () => {
    const r = addTaskFiles([], [f('ok.pdf', 'application/pdf'), f('bad.zip', 'application/zip'), f('long.mp4', 'video/mp4', 41 * MB)], 10);
    expect(r.files.map((x) => x.name)).toEqual(['ok.pdf']);
    expect(r.problem).toContain('"bad.zip" can\'t be attached');
    expect(r.problem).toContain('Send a shorter clip');
  });
  test('stops at the limit, and at none left', () => {
    const two = [f('1.pdf', 'application/pdf'), f('2.pdf', 'application/pdf')];
    expect(addTaskFiles([], two, 1)).toMatchObject({ files: [{ name: '1.pdf' }], problem: 'Only 1 file fit here.' });
    expect(addTaskFiles([], two, 0)).toEqual({ files: [], problem: 'No more files fit here.' });
  });
  test('names: the stored part of the address, and a safe local copy with an ending', () => {
    expect(storedName('/api/v1/staff/tasks/t/files/a%20b.pdf?x=1')).toBe('a b.pdf');
    expect(localName({ url: '/f/../abc', name: 'Bill.pdf', mime: 'application/pdf' })).toBe('abc.pdf');
    expect(localName({ url: '/f/abc', name: '', mime: 'text/csv' })).toBe('abc.csv');
  });
  test('a big upload gets longer than a small one, never past ten minutes', () => {
    expect(uploadTimeout([f('a', 'x', 0)])).toBe(60_000);
    expect(uploadTimeout([f('a', 'x', 40 * MB)])).toBe(600_000);
  });
});
