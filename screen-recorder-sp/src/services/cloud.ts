/** OneDrive for Business / Office 365 operations on top of the generic connector plumbing. */
import { bound, call, ConnectorError, hasConnectors, need, type Op } from './connector'
import { log } from '../lib/oplog'

/* eslint-disable @typescript-eslint/no-explicit-any */

export const cloudAvailable = hasConnectors && !!bound('createFile')

// ------------------------------------------------------------------ binary bodies
/**
 * File bodies are handed to the SDK as a plain base64 string. The SDK turns that into raw bytes
 * (application/octet-stream) because connector.ts makes sure the body parameter of CreateFile / UpdateFile says
 * `format: 'binary'` - see binaryfix.ts for the SDK source lines. Every upload is verified by size afterwards.
 */
export interface UploadCheck { name: string; sent: number; stored: number | null; ok: boolean | null; at: string; note: string }
const CHECK_KEY = 'vr.lastUpload'
let lastCheck: UploadCheck | null = (() => { try { return JSON.parse(localStorage.getItem(CHECK_KEY) ?? 'null') as UploadCheck | null } catch { return null } })()
export const lastUploadCheck = () => lastCheck
function noteCheck(name: string, sent: number, stored: number | null, note: string) {
  if (/\.json$/i.test(name) && lastCheck && !/\.json$/i.test(lastCheck.name) && stored === sent) return   // keep the last VIDEO result visible
  lastCheck = { name, sent, stored, ok: stored === null ? null : stored === sent, at: new Date().toISOString(), note }
  try { localStorage.setItem(CHECK_KEY, JSON.stringify(lastCheck)) } catch { /* ignore */ }
}
/** True when `stored` looks like the base64 TEXT of `sent` bytes (plus quotes / a small JSON wrapper). */
export const looksTextEncoded = (stored: number, sent: number) => sent > 0 && stored >= Math.ceil(sent / 3) * 4 && stored <= Math.ceil(sent / 3) * 4 + 160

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

/**
 * Undoes an upload that was stored as TEXT instead of bytes (versions before 1.2.1): `"<base64>"`, `<base64>` or
 * `{"$content-type": ..., "$content": "<base64>"}`. Returns null when the bytes are not such a text.
 * Real video files never match: WebM starts with 0x1A, MP4 with a 0x00 length byte.
 */
export function undoTextEncoding(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (bytes.length < 16) return null
  const head = String.fromCharCode(...bytes.subarray(0, 48))
  try {
    if (/^\s*\{\s*"\$content/.test(head)) {
      const j = JSON.parse(new TextDecoder().decode(bytes)) as { $content?: unknown }
      return typeof j.$content === 'string' ? b64ToBytes(j.$content) : null
    }
    if (/^"?[A-Za-z0-9+/]{32,}/.test(head)) return b64ToBytes(new TextDecoder().decode(bytes).trim().replace(/^"|"$/g, ''))
  } catch { /* not text after all */ }
  return null
}

export async function toBlob(data: any, mime: string): Promise<Blob> {
  const bytes = await toBytes(data)
  // A file stored as base64 TEXT by an older version still plays: undo the extra encoding.
  const fixed = /^(video|audio|image)\//.test(mime) && !/svg/.test(mime) ? undoTextEncoding(bytes) : null
  return new Blob([fixed ?? bytes], { type: mime })
}

export async function toJson<T>(data: any): Promise<T> {
  if (data && typeof data === 'object' && !(data instanceof Blob) && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data) && data.$content === undefined) return data as T
  const text = new TextDecoder().decode(await toBytes(data)).replace(/^﻿/, '').trim()
  try { return JSON.parse(text) as T } catch { /* maybe stored base64-encoded */ }
  return JSON.parse(new TextDecoder().decode(b64ToBytes(text.replace(/^"|"$/g, '')))) as T
}

// ------------------------------------------------------------------ OneDrive
export interface CloudEntry { id: string; name: string; path: string; size: number; modified: string; isFolder: boolean; etag?: string; webUrl?: string }

const entry = (m: any): CloudEntry => ({
  id: String(m?.Id ?? m?.id ?? ''),
  name: String(m?.Name ?? m?.name ?? m?.DisplayName ?? ''),
  path: String(m?.Path ?? m?.path ?? ''),
  size: Number(m?.Size ?? m?.size ?? 0),
  modified: String(m?.LastModified ?? m?.lastModified ?? m?.lastModifiedDateTime ?? ''),
  isFolder: !!(m?.IsFolder ?? m?.isFolder ?? m?.folder),
  etag: m?.ETag ?? m?.eTag ?? m?.etag ?? undefined,
  webUrl: m?.WebUrl ?? m?.webUrl ?? undefined,
})
const asList = (d: any): any[] => (Array.isArray(d) ? d : Array.isArray(d?.value) ? d.value : [])
const is404 = (e: unknown) => (e as ConnectorError)?.status === 404 || /\b404\b|not\s*found|itemNotFound/i.test(String((e as Error)?.message))
const isConflict = (e: unknown) => (e as ConnectorError)?.status === 409 || /already exists|nameAlreadyExists|conflict/i.test(String((e as Error)?.message))

const UPLOAD_TIMEOUT = 15 * 60_000

/** Size OneDrive reports for what it stored: from the operation's response, else from the metadata by path. */
async function storedSize(made: CloudEntry, path: string): Promise<number | null> {
  if (made.size > 0) return made.size
  const m = await metadataByPath(path).catch(() => null)
  return m && m.size > 0 ? m.size : null
}

/**
 * CreateFile(folderPath, name, body). OneDrive creates missing folders on the way.
 * The stored size is verified; a file that was not stored byte for byte is DELETED again and the call throws.
 */
export async function createFile(folder: string, name: string, blob: Blob): Promise<CloudEntry> {
  const op = need('createFile')
  const path = `${folder}/${name}`
  const b64 = await blobToBase64(blob)
  const send = () => call(op, { query: { folderPath: folder, name }, body: b64, timeoutMs: UPLOAD_TIMEOUT })
  let made: CloudEntry
  try { made = entry(await send()) }
  catch (e) {
    if (!isConflict(e)) throw e
    // A previous, interrupted upload left a file with this name: replace it.
    log(`${name} already exists in ${folder} - replacing it`)
    const old = await metadataByPath(path)
    if (!old) throw e
    await deleteFile(old.id)
    made = entry(await send())
  }
  if (!made.id) made = { ...made, id: (await metadataByPath(path).catch(() => null))?.id ?? '' }
  const stored = await storedSize(made, path)
  if (stored !== null && stored !== blob.size) {
    const text = looksTextEncoded(stored, blob.size)
    noteCheck(name, blob.size, stored, text ? 'stored as base64 text - corrupt file deleted again' : 'size mismatch - file deleted again')
    log(`upload check FAILED for ${name}: sent ${blob.size} bytes, OneDrive stored ${stored}. Deleting the corrupt file.`)
    if (made.id) await deleteFile(made.id).catch((e) => log(`could not delete the corrupt ${name}: ${String((e as Error)?.message ?? e)}`))
    forgetFileId(path)
    throw new Error(`OneDrive stored ${stored} bytes for a ${blob.size}-byte file${text ? ' (the base64 text instead of the bytes)' : ''}. The corrupt cloud file was removed; your recording is safe on this device - use Download. Please send Diagnostics > Copy diagnostics to your administrator.`)
  }
  noteCheck(name, blob.size, stored, stored === null ? 'OneDrive did not report a size - not verified' : 'stored byte for byte')
  if (stored !== null) log(`upload check OK for ${name}: ${stored} bytes`)
  if (!made.id) throw new Error('CreateFile succeeded but returned no file id')
  rememberFileId(path, made.id)
  return { ...made, size: stored ?? blob.size }
}

export async function updateFile(id: string, blob: Blob, name = 'file'): Promise<void> {
  const op = need('updateFile')
  const made = entry(await call(op, { path: [id], body: await blobToBase64(blob), timeoutMs: UPLOAD_TIMEOUT }))
  if (made.size > 0 && made.size !== blob.size) {
    noteCheck(name, blob.size, made.size, 'size mismatch after UpdateFile')
    throw new Error(`OneDrive stored ${made.size} bytes for a ${blob.size}-byte update of ${name}.`)
  }
  if (made.size > 0) noteCheck(name, blob.size, made.size, 'stored byte for byte')
}

/** Path variants tried for by-path operations: OneDrive accepts both, tenants differ on which one resolves. */
const pathVariants = (p: string) => [p, p.replace(/^\//, '')]

export async function metadataByPath(path: string): Promise<CloudEntry | null> {
  const op = bound('metaByPath')
  if (!op) return null
  let last: unknown = null
  for (const v of pathVariants(path)) {
    try { const m = entry(await call(op, { query: { path: v } })); if (m.id) return m }
    catch (e) { if (!is404(e)) last = e }
  }
  if (last) throw last
  return null
}

async function pageAll(op: Op, args: { path?: string[]; query?: Record<string, unknown> }): Promise<CloudEntry[]> {
  const tokenParam = op.params.find((p) => p.in === 'query' && /skiptoken/i.test(p.name))?.name
  const out: CloudEntry[] = []
  let token: string | undefined
  for (let page = 0; page < 60; page++) {
    const d = await call(op, { path: args.path, query: { ...(args.query ?? {}), ...(tokenParam && token ? { [tokenParam]: token } : {}) } })
    out.push(...asList(d).map(entry))                       // `value` array (V2) or a plain array (V1)
    const link: string | undefined = d?.nextLink ?? d?.['@odata.nextLink'] ?? d?.NextLink
    const m = link ? /[?&]\$?skiptoken=([^&]+)/i.exec(link) : null
    token = m ? decodeURIComponent(m[1]) : undefined
    if (!token || !tokenParam) break
    log(`${op.op}: page ${page + 2} (${out.length} entries so far)`)
  }
  return out
}
const listById = (id: string | null) => pageAll(id === null ? need('listRoot') : need('listFolder'), { path: id === null ? [] : [id] })

export interface Listing { entries: CloudEntry[]; via: string; exists: boolean }
const folderIds = new Map<string, string>()
export const resetCloudCaches = () => { folderIds.clear(); fileIds.clear() }

/**
 * Lists the recordings folder, trying every route the connector offers and logging which one worked:
 *   1. folder id from GetFolderMetadataByPath / GetFileMetadataByPath, then ListFolder(V2)
 *   2. ListFolderByPath
 *   3. walking down from the root with ListRootFolder + ListFolder
 *   4. ListFolder with the path itself as the id
 * `exists:false` means the folder is certainly not there yet. Throws when no route works - the caller then relies on
 * the library.json index (read by path) instead of treating the library as empty.
 */
export async function listFolder(folder: string): Promise<Listing> {
  const tried: string[] = []
  const note = (what: string, e: unknown) => { const m = `${what}: ${String((e as Error)?.message ?? e).slice(0, 140)}`; tried.push(m); log(`list: ${m}`) }
  const done = (entries: CloudEntry[], via: string): Listing => { log(`list: ${entries.length} entries in ${folder} via ${via}`); return { entries, via, exists: true } }
  const lister = bound('listFolder')

  if (lister) {
    const cached = folderIds.get(folder)
    if (cached) { try { return done(await listById(cached), `${lister.op} (cached folder id)`) } catch (e) { folderIds.delete(folder); note(`${lister.op} with cached id`, e) } }
    for (const key of ['folderByPath', 'metaByPath'] as const) {
      const op = bound(key)
      if (!op) continue
      for (const v of pathVariants(folder)) {
        try {
          const m = entry(await call(op, { query: { path: v } }))
          if (!m.id) { tried.push(`${op.op}("${v}") returned no id`); continue }
          const entries = await listById(m.id)
          folderIds.set(folder, m.id)
          return done(entries, `${op.op}("${v}") -> ${lister.op}`)
        } catch (e) { note(`${op.op}("${v}")`, e) }
      }
    }
  } else tried.push('ListFolder / ListFolderV2 is not bound')

  const byPath = bound('listByPath')
  if (byPath) {
    for (const v of pathVariants(folder)) {
      try { return done(await pageAll(byPath, { query: { path: v, folderPath: v } }), `${byPath.op}("${v}")`) } catch (e) { note(`${byPath.op}("${v}")`, e) }
    }
  }

  if (lister && bound('listRoot')) {
    try {
      let cur: string | null = null
      for (const seg of folder.split('/').filter(Boolean)) {
        const kids: CloudEntry[] = await listById(cur)
        const next: CloudEntry | undefined = kids.find((k) => k.name.toLowerCase() === seg.toLowerCase() && (k.isFolder || !/\.[a-z0-9]{2,5}$/i.test(k.name)))
        if (!next) { log(`list: folder ${folder} does not exist yet ("${seg}" not found walking from the root)`); return { entries: [], via: `${need('listRoot').op} walk`, exists: false } }
        cur = next.id
      }
      if (cur) { const entries = await listById(cur); folderIds.set(folder, cur); return done(entries, `${need('listRoot').op} walk -> ${lister.op}`) }
    } catch (e) { note('walk from root', e) }
  }

  if (lister) {
    for (const v of pathVariants(folder)) {
      try { return done(await listById(v), `${lister.op}(path as id "${v}")`) } catch (e) { note(`${lister.op}(path as id "${v}")`, e) }
    }
  }
  throw new Error(`Could not list ${folder}. Tried: ${tried.join(' | ') || 'no list operation is bound'}`)
}

// ---- small files addressed by PATH (index, settings, audit, sidecars): no folder listing needed -------------------
const fileIds = new Map<string, string>()          // lower-case path -> OneDrive id
export const rememberFileId = (path: string, id: string | undefined) => { if (id) fileIds.set(path.toLowerCase(), id) }
export const knownFileId = (path: string) => fileIds.get(path.toLowerCase())
export const forgetFileId = (path: string) => { fileIds.delete(path.toLowerCase()) }

/** Raw content of a file by path; null when it does not exist. */
export async function readByPath(path: string): Promise<unknown | null> {
  const byPath = bound('getContentByPath')
  let last: unknown = null
  if (byPath) {
    for (const v of pathVariants(path)) {
      try { return await call(byPath, { query: { path: v, inferContentType: false }, timeoutMs: UPLOAD_TIMEOUT }) }
      catch (e) { if (is404(e)) last = null; else last = e }
    }
    if (last === null) return null
  }
  const id = knownFileId(path) ?? (await metadataByPath(path).catch(() => null))?.id
  if (id && bound('getContent')) {
    try { return await call(need('getContent'), { path: [id], query: { inferContentType: false }, timeoutMs: UPLOAD_TIMEOUT }) }
    catch (e) { if (is404(e)) { forgetFileId(path); return null } throw e }
  }
  if (last) throw last
  if (!byPath) throw new Error('Neither GetFileContentByPath nor GetFileContent+GetFileMetadataByPath is available')
  return null
}

/** Create-or-replace `<folder>/<name>`. Returns the file id. */
export async function writeByPath(folder: string, name: string, blob: Blob): Promise<string> {
  const path = `${folder}/${name}`
  let id = knownFileId(path)
  if (!id && bound('updateFile')) id = (await metadataByPath(path).catch(() => null))?.id
  if (id && bound('updateFile')) {
    try { await updateFile(id, blob, name); rememberFileId(path, id); return id }
    catch (e) { if (!is404(e)) throw e; forgetFileId(path) }
  }
  const made = await createFile(folder, name, blob)       // replaces an existing file on a name conflict
  rememberFileId(path, made.id)
  return made.id
}

export async function getContent(id: string, path?: string): Promise<unknown> {
  const op = bound('getContent')
  if (op && id) {
    try { return await call(op, { path: [id], query: { inferContentType: false }, timeoutMs: UPLOAD_TIMEOUT }) }
    catch (e) { if (!path || !is404(e)) throw e; log(`GetFileContent(${id}) not found - trying the path ${path}`) }
  }
  if (!path) throw new Error('GetFileContent is not available')
  const d = await readByPath(path)
  if (d == null) throw new Error(`${path} was not found in OneDrive`)
  return d
}

export async function deleteFile(id: string): Promise<void> {
  try { await call(need('deleteFile'), { path: [id] }) }
  catch (e) { if (!is404(e)) throw e }
}

/**
 * CreateShareLink / CreateShareLinkV2.
 *  - V1 takes `type` and `scope` as QUERY parameters with capitalised values (View, Organization) and answers {WebUrl}.
 *  - V2 is a Microsoft Graph createLink call: a JSON BODY {type, scope} with LOWER-CASE values (view, organization)
 *    and answers a permission object {link: {webUrl}}. Up to 1.2.1 the body carried the capitalised V1 values.
 * The SDK sends a non-binary body as JSON.stringify(value) with Content-Type application/json (same executor code
 * as in binaryfix.ts), so a plain object is right here. Both spellings are tried before giving up, and the error
 * that is thrown carries the operation, the parameters and the connector's answer.
 */
export async function shareLink(id: string, scope: 'Organization' | 'Anonymous', type: 'View' | 'Edit' = 'View'): Promise<string> {
  const op = need('shareLink')
  const hasBody = op.params.some((p) => p.in === 'body')
  const hasQuery = op.params.some((p) => p.in === 'query' && /^(type|scope)$/i.test(p.name))
  const read = (d: any): string => {
    const url = d?.WebUrl ?? d?.webUrl ?? d?.link?.webUrl ?? d?.Link?.WebUrl ?? d?.link?.WebUrl ?? d?.body?.link?.webUrl ?? d?.url ?? (typeof d === 'string' ? d : '')
    return url && /^https:\/\//i.test(String(url)) ? String(url) : ''
  }
  const attempts = hasBody ? [(x: string) => x.toLowerCase(), (x: string) => x] : [(x: string) => x, (x: string) => x.toLowerCase()]
  const tried: string[] = []
  let lastAnswer: unknown
  for (const f of attempts) {
    const v = { type: f(type), scope: f(scope) }
    try {
      const d = await call(op, { path: [id], query: hasQuery || !hasBody ? v : {}, body: hasBody ? v : undefined })
      const url = read(d)
      if (url) return url
      lastAnswer = d
      tried.push(`${JSON.stringify(v)} -> no link in the answer`)
    } catch (e) { tried.push(`${JSON.stringify(v)} -> ${String((e as Error)?.message ?? e).slice(0, 220)}`) }
  }
  let answer = ''
  try { answer = lastAnswer === undefined ? '' : ` Last answer: ${JSON.stringify(lastAnswer).slice(0, 200)}` } catch { /* ignore */ }
  throw new Error(`OneDrive did not create a ${type.toLowerCase()} link for ${scope === 'Organization' ? 'your organization' : 'anyone'} (${op.op}, ${hasBody ? 'JSON body' : 'query parameters'}). ${tried.join(' | ')}.${answer} Your organization's sharing policy may not allow this kind of link - "Share in OneDrive" always works.`)
}

// ------------------------------------------------------------------ Office 365
export const mailAvailable = hasConnectors && !!bound('sendMail')
export async function sendMail(to: string, subject: string, html: string): Promise<void> {
  await call(need('sendMail'), { body: { To: to.replace(/[,\s]+/g, ';'), Subject: subject, Body: html, Importance: 'Normal' } })
}

// ------------------------------------------------------------------ calendar ("Record for a meeting")
export const calendarAvailable = hasConnectors && !!bound('calendarView')
/** Today's events from the user's default calendar, soonest first. */
export async function todaysMeetings(): Promise<{ subject: string; start: string; end: string; attendees: string[]; organizer: string }[]> {
  const op = need('calendarView')
  let calendarId = 'Calendar'
  const tables = bound('calendars')
  if (tables) {
    try {
      const list = asList(await call(tables, {}))
      const def = list.find((c: any) => /^calendar$/i.test(String(c?.DisplayName ?? c?.displayName ?? c?.name ?? c?.Name ?? ''))) ?? list[0]
      calendarId = String(def?.Name ?? def?.name ?? def?.id ?? def?.Id ?? calendarId)
    } catch (e) { log(`calendar: could not list calendars (${String((e as Error)?.message ?? e).slice(0, 120)}) - using "Calendar"`) }
  }
  const from = new Date(); from.setHours(0, 0, 0, 0)
  const to = new Date(from.getTime() + 86400_000)
  const a = from.toISOString(), b = to.toISOString()
  const d = await call(op, { path: [calendarId], query: { calendarId, table: calendarId, startDateTimeOffset: a, endDateTimeOffset: b, startDateTimeUtc: a, endDateTimeUtc: b, startDateTime: a, endDateTime: b, $top: 50, $orderby: 'start/dateTime' } })
  const when = (x: any): string => { const v = typeof x === 'object' && x ? x.dateTime ?? x.DateTime : x; if (!v) return ''; const s = String(v); const t = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z'); return isNaN(t.getTime()) ? '' : t.toISOString() }
  const people = (x: any): string[] => (Array.isArray(x) ? x.map((p) => String(p?.emailAddress?.address ?? p?.address ?? p ?? '')) : String(x ?? '').split(/[;,]/)).map((s) => s.trim()).filter((s) => /^[^\s@]+@[^\s@]+$/.test(s))
  return asList(d).map((e: any) => ({
    subject: String(e?.subject ?? e?.Subject ?? '(no subject)'),
    start: when(e?.start ?? e?.Start), end: when(e?.end ?? e?.End),
    attendees: [...new Set([...people(e?.requiredAttendees ?? e?.RequiredAttendees), ...people(e?.optionalAttendees ?? e?.OptionalAttendees), ...people(e?.attendees)])].slice(0, 60),
    organizer: String(e?.organizer?.emailAddress?.address ?? e?.organizer ?? e?.Organizer ?? ''),
  })).filter((e) => e.start).sort((x, y) => x.start.localeCompare(y.start))
}
