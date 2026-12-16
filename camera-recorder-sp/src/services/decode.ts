/**
 * Decoding of file content returned by connector calls. No imports on purpose: tests/download-proof.mjs runs this
 * file against the real SDK executor.
 */
const B64 = /^[A-Za-z0-9+/\r\n]+={0,2}\s*$/
const looksBase64 = (s: string) => s.length >= 4 && B64.test(s.slice(0, 4096)) && (s.length < 4096 || /^[A-Za-z0-9+/=\r\n]*$/.test(s.slice(-64)))
export function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64.replace(/\s+/g, ''))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}
function latin1ToBytes(s: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff
  return out
}
/* eslint-disable @typescript-eslint/no-explicit-any */
const tag = (x: unknown) => Object.prototype.toString.call(x).slice(8, -1)
/** What kind of value the connector call returned - for the log. */
export function describeShape(data: any): string {
  if (data == null) return String(data)
  const t = tag(data)
  if (t === 'String') return `string(${data.length}${data.startsWith('data:') ? ', data URI' : looksBase64(data) ? ', base64' : ', one char per byte'})`
  if (t === 'Blob' || t === 'File') return `Blob(${data.size}, ${data.type || 'no type'})`
  if (t === 'ArrayBuffer' || t === 'SharedArrayBuffer') return `${t}(${data.byteLength})`
  if (ArrayBuffer.isView(data)) return `${t}(${data.byteLength})`
  if (Array.isArray(data)) return `Array(${data.length})`
  if (typeof data === 'object') return `object{${Object.keys(data).slice(0, 6).join(',')}}`
  return typeof data
}
/**
 * Whatever GetFileContent hands back -> bytes. The SDK returns (runtimeDataClient._executeRequest):
 *   Uint8Array for application/octet-stream, a string with one character per byte for any other binary type
 *   (video/mp4, video/webm), a base64 string for image/..., parsed JSON for application/json.
 * Also accepted: ArrayBuffer / typed arrays / Blob (from this or another frame), data URIs, {"$content"} envelopes,
 * arrays of numbers and index-keyed objects ({"0":26,"1":69,...}).
 */
export async function toBytes(data: any): Promise<Uint8Array<ArrayBuffer>> {
  if (data == null) throw new Error('The connector returned no file content')
  const t = tag(data)
  if (t === 'Blob' || t === 'File') return new Uint8Array(await data.arrayBuffer())
  if (t === 'ArrayBuffer' || t === 'SharedArrayBuffer') return new Uint8Array(data.slice(0) as ArrayBuffer)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer)
  if (Array.isArray(data) && data.every((x) => typeof x === 'number')) return Uint8Array.from(data)
  if (typeof data === 'object') {
    const c = data.$content ?? data['$content'] ?? data.body?.$content ?? data.content ?? data.Content ?? (data.statusCode !== undefined || data.headers !== undefined ? data.body : undefined)
    if (typeof c === 'string') return looksBase64(c) ? b64ToBytes(c) : toBytes(c)
    if (c != null) return toBytes(c)
    const keys = Object.keys(data)
    if (keys.length && keys.length === Number(keys[keys.length - 1]) + 1 && typeof data[0] === 'number') return Uint8Array.from(keys.map((k) => data[k] as number))
    return new TextEncoder().encode(JSON.stringify(data))      // JSON content types arrive already parsed
  }
  let s = String(data)
  if (s.length > 1 && s[0] === '"' && s[s.length - 1] === '"' && looksBase64(s.slice(1, -1))) s = s.slice(1, -1)
  if (s.startsWith('data:')) return b64ToBytes(s.slice(s.indexOf(',') + 1))
  if (looksBase64(s)) { try { return b64ToBytes(s) } catch { /* not base64 after all */ } }
  return latin1ToBytes(s)
}
