/**
 * Writes assets/sounds/alert.wav: the short two-note chime the app plays for a
 * new enquiry / update while it is open (Settings → Sounds). Generated, not
 * downloaded, so there is no licence question. Re-run after changing it:
 *   node scripts/make-alert-sound.mjs
 */
import { writeFileSync } from 'node:fs';

const RATE = 22050;
const notes = [
  { hz: 880, start: 0, len: 0.16 },
  { hz: 1318.5, start: 0.12, len: 0.3 },
];
const total = Math.ceil(0.45 * RATE);
const pcm = new Int16Array(total);
for (const n of notes) {
  const s0 = Math.floor(n.start * RATE);
  const len = Math.floor(n.len * RATE);
  for (let i = 0; i < len && s0 + i < total; i += 1) {
    const t = i / RATE;
    const attack = Math.min(1, i / (0.008 * RATE));
    const decay = Math.exp(-t * 9);
    const v = Math.sin(2 * Math.PI * n.hz * t) * attack * decay * 0.5;
    pcm[s0 + i] = Math.max(-32767, Math.min(32767, pcm[s0 + i] + v * 32767));
  }
}
const data = Buffer.from(pcm.buffer);
const head = Buffer.alloc(44);
head.write('RIFF', 0); head.writeUInt32LE(36 + data.length, 4); head.write('WAVE', 8);
head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
head.writeUInt32LE(RATE, 24); head.writeUInt32LE(RATE * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
head.write('data', 36); head.writeUInt32LE(data.length, 40);
writeFileSync(new URL('../assets/sounds/alert.wav', import.meta.url), Buffer.concat([head, data]));
console.log(`alert.wav: ${(head.length + data.length) / 1000} kB`);
