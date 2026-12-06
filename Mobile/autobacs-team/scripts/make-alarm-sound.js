// 12 s alarm tone: groups of four short two-tone beeps (C6/E6 + a soft octave),
// each group followed by a pause. 22.05 kHz mono 16-bit PCM WAV, no samples from anywhere.
const fs = require('fs');
const out = process.argv[2];
const RATE = 22050, SECONDS = 12;
const n = RATE * SECONDS;
const pcm = new Int16Array(n);
const beep = 0.16, gap = 0.07, group = 4, pause = 0.45;
const cycle = group * (beep + gap) + pause;
for (let i = 0; i < n; i++) {
  const t = i / RATE;
  const c = t % cycle;
  const k = Math.floor(c / (beep + gap));
  const within = c - k * (beep + gap);
  let v = 0;
  if (k < group && within < beep) {
    const f = k % 2 ? 1318.5 : 1046.5;
    const env = Math.min(1, within / 0.008) * Math.min(1, (beep - within) / 0.012);
    v = env * (0.75 * Math.sin(2 * Math.PI * f * t) + 0.2 * Math.sin(2 * Math.PI * 2 * f * t));
  }
  // gentle fade-in over the first second so it never startles at full blast
  v *= Math.min(1, 0.55 + t * 0.45);
  pcm[i] = Math.max(-1, Math.min(1, v)) * 30000;
}
const data = Buffer.from(pcm.buffer);
const h = Buffer.alloc(44);
h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
h.write('data', 36); h.writeUInt32LE(data.length, 40);
fs.writeFileSync(out, Buffer.concat([h, data]));
console.log(out, (44 + data.length) / 1024 | 0, 'KB');
