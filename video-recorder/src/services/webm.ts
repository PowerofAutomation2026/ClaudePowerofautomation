/**
 * Chrome writes MediaRecorder WebM files without a Duration, so other players cannot show the length or seek.
 * This adds the Duration element to the Segment Info. Anything unexpected -> the original blob is returned untouched.
 */
const ID_EBML = 0x1a45dfa3, ID_SEGMENT = 0x18538067, ID_INFO = 0x1549a966, ID_DURATION = 0x4489, ID_SCALE = 0x2ad7b1

function readId(b: Uint8Array, p: number): [number, number] | null {
  const first = b[p]
  if (first === undefined) return null
  let len = 1
  for (let m = 0x80; len <= 4 && !(first & m); m >>= 1) len++
  if (len > 4 || p + len > b.length) return null
  let id = 0
  for (let i = 0; i < len; i++) id = id * 256 + b[p + i]
  return [id, len]
}
/** [value, byte length, unknown-size flag] */
function readSize(b: Uint8Array, p: number): [number, number, boolean] | null {
  const first = b[p]
  if (first === undefined) return null
  let len = 1
  for (let m = 0x80; len <= 8 && !(first & m); m >>= 1) len++
  if (len > 8 || p + len > b.length) return null
  let v = first & (0xff >> len), ones = v === (0xff >> len)
  for (let i = 1; i < len; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 0xff) ones = false }
  return [v, len, ones]
}
function writeSize(v: number, len: number): Uint8Array | null {
  if (v >= 2 ** (7 * len) - 1) return null
  const out = new Uint8Array(len)
  for (let i = len - 1; i >= 0; i--) { out[i] = v % 256; v = Math.floor(v / 256) }
  out[0] |= 0x80 >> (len - 1)
  return out
}

export async function fixWebmDuration(blob: Blob, durationMs: number): Promise<Blob> {
  try {
    if (!/webm/i.test(blob.type) || !(durationMs > 0)) return blob
    const head = new Uint8Array(await blob.slice(0, Math.min(blob.size, 4096)).arrayBuffer())
    let p = 0
    const ebml = readId(head, p); if (!ebml || ebml[0] !== ID_EBML) return blob
    p += ebml[1]; const es = readSize(head, p); if (!es) return blob
    p += es[1] + es[0]
    const seg = readId(head, p); if (!seg || seg[0] !== ID_SEGMENT) return blob
    p += seg[1]; const ss = readSize(head, p); if (!ss || !ss[2]) return blob          // only "unknown size" segments (what MediaRecorder writes) are safe to grow
    p += ss[1]
    // walk the first children of the Segment until Info
    for (let guard = 0; guard < 8; guard++) {
      const id = readId(head, p); if (!id) return blob
      const sz = readSize(head, p + id[1]); if (!sz || sz[2]) return blob
      const bodyStart = p + id[1] + sz[1], bodyEnd = bodyStart + sz[0]
      if (id[0] !== ID_INFO) { p = bodyEnd; continue }
      if (bodyEnd > head.length) return blob
      let scale = 1_000_000
      for (let q = bodyStart; q < bodyEnd;) {
        const cid = readId(head, q); if (!cid) return blob
        const cs = readSize(head, q + cid[1]); if (!cs) return blob
        const cb = q + cid[1] + cs[1]
        if (cid[0] === ID_DURATION) return blob                                           // already has one
        if (cid[0] === ID_SCALE) { scale = 0; for (let i = 0; i < cs[0]; i++) scale = scale * 256 + head[cb + i] }
        q = cb + cs[0]
      }
      const dur = new Uint8Array(11)
      dur[0] = 0x44; dur[1] = 0x89; dur[2] = 0x88
      new DataView(dur.buffer).setFloat64(3, (durationMs * 1_000_000) / (scale || 1_000_000))
      const newSize = writeSize(sz[0] + dur.length, sz[1]); if (!newSize) return blob
      return new Blob([head.slice(0, p + id[1]), newSize as Uint8Array<ArrayBuffer>, head.slice(bodyStart, bodyEnd), dur, blob.slice(bodyEnd)], { type: blob.type })
    }
    return blob
  } catch { return blob }
}
