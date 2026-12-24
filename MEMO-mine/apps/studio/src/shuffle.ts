/* Lossless compact container for splat frames inside .exclip files (scene.native.container = {shuffle:true, key:K}).
   Each Spark-packed splat is 16 bytes of mixed fields. Writing all first bytes, then all second bytes, ... ("byte
   planes") lets gzip find far more repetition. Splat frames are additionally stored as the byte-wise difference from
   the previous frame (mod 256), with a full key frame every K frames so seeking stays cheap. Decoding gives back the
   exact original bytes. Written by scripts/make_memory.py (package). */

export async function gunzip(bytes: Uint8Array, size?: number): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const buf = await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    return new Uint8Array(buf);
  }
  const {gunzipSync} = await import('fflate');
  return gunzipSync(bytes, size ? {out: new Uint8Array(size)} : undefined);
}

/** byte planes (16 x n) -> interleaved records (n x 16) */
export function unshuffle(planes: Uint8Array, stride = 16): Uint8Array {
  const n = planes.length / stride, out = new Uint8Array(planes.length);
  for (let b = 0; b < stride; b++) { const base = b * n; for (let j = 0, o = b; j < n; j++, o += stride) out[o] = planes[base + j]; }
  return out;
}

/** A loader for frame i of a shuffled (and optionally frame-delta) stream. read(i) gives the stored bytes of frame i. */
export function shuffledFrames(read: (i: number) => Promise<Uint8Array>, count: number, key: number) {
  let lastIndex = -1, lastRaw: Uint8Array | null = null, chain: Promise<unknown> = Promise.resolve();
  const decodeOne = async (i: number, prev: Uint8Array | null) => {
    const raw = unshuffle(await gunzip(await read(i), count * 16));
    if (key > 0 && i % key !== 0) {
      if (!prev) throw Error('delta frame without its predecessor');
      for (let k = 0; k < raw.length; k++) raw[k] = raw[k] + prev[k];   // Uint8Array wraps mod 256
    }
    return raw;
  };
  return (index: number): Promise<Uint32Array> => {
    const job = chain.then(async () => {
      let start = key > 0 ? index - (index % key) : index, prev: Uint8Array | null = null;
      if (key > 0 && lastRaw && lastIndex >= start && lastIndex < index) { start = lastIndex + 1; prev = lastRaw; }
      else if (key > 0 && lastRaw && lastIndex === index) return new Uint32Array(lastRaw.slice().buffer);
      for (let i = start; i <= index; i++) prev = await decodeOne(i, prev);
      lastIndex = index; lastRaw = prev;
      if (prev!.length !== count * 16) throw Error('Invalid compact splat frame size');
      return new Uint32Array(prev!.slice().buffer);
    });
    chain = job.catch(() => {});
    return job;
  };
}
