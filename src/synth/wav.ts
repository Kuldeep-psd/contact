/** Bytes before the sound begins. */
export const HEAD = 44;
/** Bytes for one moment: left and right, 24 bits each. */
const FRAME = 6;
/** Seconds over which a cut edge fades, so that it does not click. */
const SOFT = 0.01;

function head(bytes: number, sampleRate: number) {
  const v = new DataView(new ArrayBuffer(HEAD));
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  v.setUint32(4, 36 + bytes, true);
  text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * FRAME, true);
  v.setUint16(32, FRAME, true);
  v.setUint16(34, 24, true);
  text(36, 'data');
  v.setUint32(40, bytes, true);
  return v.buffer;
}

/** An interleaved block as 24-bit samples. */
export function to24(block: Float32Array) {
  const out = new Uint8Array(block.length * 3);
  for (let i = 0; i < block.length; i++) {
    const v = Math.round(Math.max(-1, Math.min(1, block[i])) * 8388607);
    out[i * 3] = v;
    out[i * 3 + 1] = v >> 8;
    out[i * 3 + 2] = v >> 16;
  }
  return out;
}

/** A 24-bit stereo WAV from blocks that `to24` made. */
export const wav = (blocks: Uint8Array<ArrayBuffer>[], sampleRate: number) =>
  new Blob([head(blocks.reduce((n, b) => n + b.length, 0), sampleRate), ...blocks], { type: 'audio/wav' });

/** A 24-bit stereo WAV from interleaved blocks. */
export const encodeWav = (blocks: Float32Array[], sampleRate: number) => wav(blocks.map(to24), sampleRate);

/** The part of such a WAV between two moments, in seconds. Only its edges are read, however long it is. */
export async function cutWav(file: Blob, from: number, to: number, sampleRate: number): Promise<Blob> {
  const at = (s: number) => Math.max(HEAD, Math.min(file.size, HEAD + Math.round(s * sampleRate) * FRAME));
  const [a, b] = [at(from), at(to)];
  const soft = Math.min(Math.round(SOFT * sampleRate), Math.floor((b - a) / FRAME / 2)) * FRAME;
  /** An edge, fading in or out if something was cut off there. */
  const edge = async (start: number, cut: boolean, rising: boolean) => {
    const bytes = new Uint8Array(await file.slice(start, start + soft).arrayBuffer());
    if (cut)
      for (let i = 0; i < soft; i += 3) {
        const part = Math.floor(i / FRAME) / (soft / FRAME);
        const v = Math.round((((bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16)) << 8) >> 8) * (rising ? part : 1 - part));
        bytes[i] = v;
        bytes[i + 1] = v >> 8;
        bytes[i + 2] = v >> 16;
      }
    return bytes;
  };
  return new Blob([head(b - a, sampleRate), await edge(a, a > HEAD, true), file.slice(a + soft, b - soft), await edge(b - soft, b < file.size, false)], { type: 'audio/wav' });
}
