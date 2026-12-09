/** OneDrive for Business / Office 365 operations on top of the generic connector plumbing. */
import { bound, call, ConnectorError, hasConnectors, need } from './connector'
import { log } from '../lib/oplog'

/* eslint-disable @typescript-eslint/no-explicit-any */

export const cloudAvailable = hasConnectors && !!bound('createFile')

// ------------------------------------------------------------------ binary bodies
/**
 * How a binary request body is handed to the SDK.
 *  - 'base64'  : a plain base64 string. The code-apps SDK decodes it to raw bytes when the generated schema marks
 *                the body parameter as `format: binary` (OneDrive CreateFile / UpdateFile do).
 *  - 'content' : the Logic Apps style envelope {"$content-type": mime, "$content": base64}.
 * THIS is the single place to change if uploads arrive corrupted in your tenant.
 */
export type BodyShape = 'base64' | 'content'
const SHAPE_KEY = 'vr.bodyShape'
let shape: BodyShape = (() => { try { return localStorage.getItem(SHAPE_KEY) === 'content' ? 'content' : 'base64' } catch { return 'base64' } })()
export const getBodyShape = () => shape
export function setBodyShape(s: BodyShape) { shape = s; try { localStorage.setItem(SHAPE_KEY, s) } catch { /* ignore */ } }
const otherShape = (s: BodyShape): BodyShape => (s === 'base64' ? 'content' : 'base64')

export function encodeBinary(b64: string, mime: string, as: BodyShape = shape): unknown {
  return as === 'base64' ? b64 : { '$content-type': mime, '$content': b64 }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const fr = new FileReader()
    fr.onload = () => { const s = String(fr.result); resolve(s.slice(s.indexOf(',') + 1)) }
    fr.onerror = () => reject(fr.error ?? new Error('Could not read the recording'))
    fr.readAsDataURL(blob)
  })
}

const B64 = /^[A-Za-z0-9+/\r\n]+={0,2}\s*$/
const looksBase64 = (s: string) => s.length >= 4 && B64.test(s.slice(0, 4096)) && (s.length < 4096 || /^[A-Za-z0-9+/=\r\n]*$/.test(s.slice(-64)))
function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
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

/**
 * Whatever GetFileContent hands back -> bytes. Seen in the wild: Uint8Array (application/octet-stream),
 * a "binary string" with one char per byte (other content types), a base64 string (images), a data: URI,
 * {"$content": base64}, ArrayBuffer or Blob.
 */
export async function toBytes(data: any): Promise<Uint8Array<ArrayBuffer>> {
  if (data == null) throw new Error('The connector returned no file content')
  if (data instanceof Blob) return new Uint8Array(await data.arrayBuffer())
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer)
  if (typeof data === 'object') {
    const c = data.$content ?? data['$content'] ?? data.body?.$content ?? data.content ?? data.Content
    if (typeof c === 'string') return b64ToBytes(c)
    if (c != null) return toBytes(c)
    return new TextEncoder().encode(JSON.stringify(data))      // JSON content types arrive already parsed
  }
  let s = String(data)
  if (s.length > 1 && s[0] === '"' && s[s.length - 1] === '"') s = s.slice(1, -1)   // JSON-stringified base64
  if (s.startsWith('data:')) return b64ToBytes(s.slice(s.indexOf(',') + 1))
  if (looksBase64(s)) { try { return b64ToBytes(s) } catch { /* not base64 after all */ } }
  return latin1ToBytes(s)
}

export async function toBlob(data: any, mime: string): Promise<Blob> {
  let bytes = await toBytes(data)
  // An upload that was stored as base64 TEXT (wrong body shape) still plays: undo the extra encoding.
  if (bytes.length > 16 && /^video\//.test(mime)) {
    const head = String.fromCharCode(...bytes.subarray(0, 64))
    if (/^"?[A-Za-z0-9+/]{32,}/.test(head)) { try { bytes = b64ToBytes(new TextDecoder().decode(bytes).replace(/^"|"$/g, '')) } catch { /* keep as is */ } }
  }
  return new Blob([bytes], { type: mime })
}

export async function toJson<T>(data: any): Promise<T> {
  if (data && typeof data === 'object' && !(data instanceof Blob) && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data) && data.$content === undefined) return data as T
  const text = new TextDecoder().decode(await toBytes(data)).replace(/^﻿/, '').trim()
  try { return JSON.parse(text) as T } catch { /* maybe stored base64-encoded */ }
  return JSON.parse(new TextDecoder().decode(b64ToBytes(text.replace(/^"|"$/g, '')))) as T
}

// ------------------------------------------------------------------ OneDrive
export interface CloudEntry { id: string; name: string; path: string; size: number; modified: string; isFolder: boolean }

const entry = (m: any): CloudEntry => ({
  id: String(m?.Id ?? m?.id ?? ''),
  name: String(m?.Name ?? m?.name ?? m?.DisplayName ?? ''),
  path: String(m?.Path ?? m?.path ?? ''),
  size: Number(m?.Size ?? m?.size ?? 0),
  modified: String(m?.LastModified ?? m?.lastModified ?? m?.lastModifiedDateTime ?? ''),
  isFolder: !!(m?.IsFolder ?? m?.isFolder ?? m?.folder),
})
const asList = (d: any): any[] => (Array.isArray(d) ? d : Array.isArray(d?.value) ? d.value : [])
const is404 = (e: unknown) => (e as ConnectorError)?.status === 404 || /\b404\b|not\s*found|itemNotFound/i.test(String((e as Error)?.message))
const isConflict = (e: unknown) => (e as ConnectorError)?.status === 409 || /already exists|nameAlreadyExists|conflict/i.test(String((e as Error)?.message))

const UPLOAD_TIMEOUT = 15 * 60_000

async function sendBinary(send: (body: unknown) => Promise<any>, b64: string, mime: string): Promise<any> {
  try { return await send(encodeBinary(b64, mime, shape)) }
  catch (e) {
    if ((e as ConnectorError)?.status !== 400 || isConflict(e)) throw e
    const alt = otherShape(shape)
    log(`upload rejected with HTTP 400 using body shape "${shape}" - retrying once with "${alt}"`)
    const res = await send(encodeBinary(b64, mime, alt))
    setBodyShape(alt)
    return res
  }
}

/** CreateFile(folderPath, name, body). OneDrive creates missing folders on the way. Verifies the stored size. */
export async function createFile(folder: string, name: string, blob: Blob): Promise<CloudEntry> {
  const op = need('createFile')
  const mime = blob.type || 'application/octet-stream'
  const b64 = await blobToBase64(blob)
  const send = (body: unknown) => call(op, { query: { folderPath: folder, name }, body, timeoutMs: UPLOAD_TIMEOUT })
  const attempt = async (): Promise<CloudEntry> => {
    try { return entry(await sendBinary(send, b64, mime)) }
    catch (e) {
      if (!isConflict(e)) throw e
      // A previous, interrupted upload left a file with this name: replace it.
      log(`${name} already exists in ${folder} - replacing it`)
      const old = await metadataByPath(`${folder}/${name}`)
      if (!old) throw e
      await deleteFile(old.id)
      return entry(await sendBinary(send, b64, mime))
    }
  }
  let made = await attempt()
  if (made.size > 0 && made.size !== blob.size) {
    // The bytes were not stored 1:1 (typically the base64 TEXT was saved). Try the other body shape once.
    const alt = otherShape(shape)
    log(`size check failed for ${name}: sent ${blob.size} bytes, OneDrive stored ${made.size}. Retrying with body shape "${alt}"`)
    if (made.id) await deleteFile(made.id).catch(() => undefined)
    const before = shape
    setBodyShape(alt)
    try { made = await attempt() } catch (e) { setBodyShape(before); throw e }
    if (made.size > 0 && made.size !== blob.size) {
      setBodyShape(before)
      if (made.id) await deleteFile(made.id).catch(() => undefined)
      throw new Error(`OneDrive stored ${made.size} bytes for a ${blob.size}-byte file with both body shapes - the connector runtime is not sending raw bytes. Your recording is safe locally; use Download. (See Diagnostics > Copy diagnostics.)`)
    }
  }
  if (!made.id) throw new Error('CreateFile succeeded but returned no file id')
  return made
}

export async function updateFile(id: string, blob: Blob): Promise<void> {
  const op = need('updateFile')
  const b64 = await blobToBase64(blob)
  await sendBinary((body) => call(op, { path: [id], body, timeoutMs: UPLOAD_TIMEOUT }), b64, blob.type || 'application/octet-stream')
}

export async function metadataByPath(path: string): Promise<CloudEntry | null> {
  const op = bound('metaByPath')
  if (!op) return null
  try { const m = entry(await call(op, { query: { path } })); return m.id ? m : null }
  catch (e) { if (is404(e)) return null; throw e }
}

async function listById(id: string | null): Promise<CloudEntry[]> {
  const op = id === null ? need('listRoot') : need('listFolder')
  const tokenParam = op.params.find((p) => p.in === 'query' && /skiptoken/i.test(p.name))?.name
  const out: CloudEntry[] = []
  let token: string | undefined
  for (let page = 0; page < 40; page++) {
    const d = await call(op, { path: id === null ? [] : [id], query: tokenParam && token ? { [tokenParam]: token } : {} })
    out.push(...asList(d).map(entry))
    const link: string | undefined = d?.nextLink ?? d?.['@odata.nextLink']
    const m = link ? /[?&]\$?skiptoken=([^&]+)/i.exec(link) : null
    token = m ? decodeURIComponent(m[1]) : undefined
    if (!token || !tokenParam) break
  }
  return out
}

const folderIds = new Map<string, string>()
async function folderId(folder: string): Promise<string | null> {
  const hit = folderIds.get(folder)
  if (hit) return hit
  let id: string | null = null
  let walked = false
  try { id = (await metadataByPath(folder))?.id ?? null; walked = !bound('metaByPath') }
  catch (e) { log(`folder lookup by path failed (${String((e as Error).message).slice(0, 100)}) - walking from the root instead`); walked = true }
  if (!id && (walked || !bound('metaByPath')) && bound('listRoot')) {
    let cur: string | null = null
    for (const seg of folder.split('/').filter(Boolean)) {
      const kids: CloudEntry[] = await listById(cur)
      const next: CloudEntry | undefined = kids.find((k) => k.isFolder && k.name.toLowerCase() === seg.toLowerCase())
      if (!next) return null
      cur = next.id
    }
    id = cur
  }
  if (id) folderIds.set(folder, id)
  return id
}

/** Lists the recordings folder. A folder that does not exist yet is simply empty. */
export async function listFolder(folder: string): Promise<CloudEntry[]> {
  const id = await folderId(folder)
  if (!id) return []
  try { return await listById(id) }
  catch (e) { if (is404(e)) { folderIds.delete(folder); return [] } throw e }
}

export async function getContent(id: string, path?: string): Promise<unknown> {
  const op = bound('getContent')
  if (op) return call(op, { path: [id], query: { inferContentType: false }, timeoutMs: UPLOAD_TIMEOUT })
  if (!path) throw new Error('GetFileContent is not available')
  return call(need('getContentByPath'), { query: { path, inferContentType: false }, timeoutMs: UPLOAD_TIMEOUT })
}

export async function deleteFile(id: string): Promise<void> {
  try { await call(need('deleteFile'), { path: [id] }) }
  catch (e) { if (!is404(e)) throw e }
}

export async function shareLink(id: string, scope: 'Organization' | 'Anonymous'): Promise<string> {
  const op = need('shareLink')
  const hasBody = op.params.some((p) => p.in === 'body')
  const d = await call(op, { path: [id], query: { type: 'View', scope }, body: hasBody ? { type: 'View', scope } : undefined })
  const url = d?.WebUrl ?? d?.webUrl ?? d?.link?.webUrl ?? d?.Link?.WebUrl ?? d?.url ?? (typeof d === 'string' ? d : '')
  if (!url || !/^https?:\/\//i.test(String(url))) throw new Error('The connector did not return a share link')
  return String(url)
}

// ------------------------------------------------------------------ Office 365
export async function myProfile(): Promise<{ name: string; email: string } | null> {
  const op = bound('myProfile')
  if (!op) return null
  const u = await call(op, { timeoutMs: 15_000 })
  const name = u?.displayName ?? u?.DisplayName ?? ''
  const email = u?.mail ?? u?.Mail ?? u?.userPrincipalName ?? u?.UserPrincipalName ?? ''
  return name || email ? { name: String(name || email), email: String(email) } : null
}

export const mailAvailable = hasConnectors && !!bound('sendMail')
export async function sendMail(to: string, subject: string, html: string): Promise<void> {
  await call(need('sendMail'), { body: { To: to.replace(/[,\s]+/g, ';'), Subject: subject, Body: html, Importance: 'Normal' } })
}
