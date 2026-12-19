/** 24-bit stereo WAV from interleaved blocks. */
export function encodeWav(blocks: Float32Array[], sampleRate: number): Blob {
  const samples = blocks.reduce((n, b) => n + b.length, 0);
  const bytes = samples * 3;
  const head = new DataView(new ArrayBuffer(44));
  const text = (at: number, s: string) => [...s].forEach((c, i) => head.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  head.setUint32(4, 36 + bytes, true);
  text(8, 'WAVEfmt ');
  head.setUint32(16, 16, true);
  head.setUint16(20, 1, true);
  head.setUint16(22, 2, true);
  head.setUint32(24, sampleRate, true);
  head.setUint32(28, sampleRate * 6, true);
  head.setUint16(32, 6, true);
  head.setUint16(34, 24, true);
  text(36, 'data');
  head.setUint32(40, bytes, true);
  const parts: BlobPart[] = [head.buffer as ArrayBuffer];
  for (const b of blocks) {
    const out = new Uint8Array(b.length * 3);
    for (let i = 0; i < b.length; i++) {
      const v = Math.round(Math.max(-1, Math.min(1, b[i])) * 8388607);
      out[i * 3] = v;
      out[i * 3 + 1] = v >> 8;
      out[i * 3 + 2] = v >> 16;
    }
    parts.push(out);
  }
  return new Blob(parts, { type: 'audio/wav' });
}
