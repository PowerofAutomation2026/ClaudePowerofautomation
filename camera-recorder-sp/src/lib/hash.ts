/** SHA-256 of a Blob as lower-case hex (Web Crypto; needs HTTPS or localhost). No imports: unit-tested directly. */
export async function sha256Hex(data: Blob | ArrayBuffer | Uint8Array): Promise<string> {
  const buf = data instanceof Blob ? await data.arrayBuffer() : data instanceof Uint8Array ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('This page cannot compute a SHA-256 checksum (Web Crypto needs HTTPS).')
  const d = new Uint8Array(await subtle.digest('SHA-256', buf as ArrayBuffer))
  let out = ''
  for (let i = 0; i < d.length; i++) out += d[i].toString(16).padStart(2, '0')
  return out
}
export const shortHash = (h: string) => (h ? `${h.slice(0, 8)}…${h.slice(-8)}` : '-')
