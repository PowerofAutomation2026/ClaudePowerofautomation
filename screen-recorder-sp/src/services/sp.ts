/**
 * SharePoint / Office 365 operations on top of the generic connector plumbing.
 *
 * What is used for what:
 *   CreateFile                 every NEW file: video, sidecar, note, audit batch (raw bytes - see binaryfix.ts)
 *   GetFileContentByPath       reading files
 *   Send an HTTP request to SharePoint (REST, always through lib/spguard.ts):
 *                              folder listings, file properties, creating the library, overwriting HELPER files
 *                              (names starting with "_"), the retention label, the sharing link fallback
 *   GetDataSets / GetAllTables the site and library pickers
 * There is no update and no delete call in this file, and none is bound in connector.ts.
 *
 * VERIFIED here: the request building, against the real SDK executor (tests/upload-proof.mjs) and the fake.
 * NOT verified against a tenant: the exact answers of the SharePoint connector and of SharePoint REST.
 */
import { checkRest, isHelperName } from '../lib/spguard'
import { log } from '../lib/oplog'
import { normPath, restQuote, serverRelative, sitePath } from '../lib/spUrl'
import { bound, call, ConnectorError, hasConnectors, need } from './connector'

/* eslint-disable @typescript-eslint/no-explicit-any */

export const cloudAvailable = hasConnectors && !!bound('createFile')
export const restAvailable = hasConnectors && !!bound('httpRequest')

// ------------------------------------------------------------------ binary bodies
export interface UploadCheck { name: string; sent: number; stored: number | null; ok: boolean | null; at: string; note: string }
const CHECK_KEY = 'sr.lastUpload'
let lastCheck: UploadCheck | null = (() => { try { return JSON.parse(localStorage.getItem(CHECK_KEY) ?? 'null') as UploadCheck | null } catch { return null } })()
export const lastUploadCheck = () => lastCheck
export function noteCheck(name: string, sent: number, stored: number | null, note: string) {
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
/** Whatever GetFileContent hands back -> bytes (Uint8Array, binary string, base64, data URI, {"$content"}, ArrayBuffer, Blob). */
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
  if (s.length > 1 && s[0] === '"' && s[s.length - 1] === '"') s = s.slice(1, -1)
  if (s.startsWith('data:')) return b64ToBytes(s.slice(s.indexOf(',') + 1))
  if (looksBase64(s)) { try { return b64ToBytes(s) } catch { /* not base64 after all */ } }
  return latin1ToBytes(s)
}
export const toBlob = async (data: any, mime: string): Promise<Blob> => new Blob([await toBytes(data)], { type: mime })
export async function toJson<T>(data: any): Promise<T> {
  if (data && typeof data === 'object' && !(data instanceof Blob) && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data) && data.$content === undefined) return data as T
  const text = new TextDecoder().decode(await toBytes(data)).replace(/^﻿/, '').trim()
  try { return JSON.parse(text) as T } catch { /* maybe stored base64-encoded */ }
  return JSON.parse(new TextDecoder().decode(b64ToBytes(text.replace(/^"|"$/g, '')))) as T
}

// ------------------------------------------------------------------ helpers
const asList = (d: any): any[] => (Array.isArray(d) ? d : Array.isArray(d?.value) ? d.value : Array.isArray(d?.d?.results) ? d.d.results : Array.isArray(d?.results) ? d.results : [])
const msg = (e: unknown) => String((e as Error)?.message ?? e)
export const is404 = (e: unknown) => (e as ConnectorError)?.status === 404 || /\b404\b|not\s*found|does not exist|itemNotFound|FileNotFound/i.test(msg(e))
export const isConflict = (e: unknown) => (e as ConnectorError)?.status === 409 || /already exists|nameAlreadyExists|conflict/i.test(msg(e))
export const isDenied = (e: unknown) => [401, 403].includes((e as ConnectorError)?.status ?? 0) || /access\s*denied|unauthorized|forbidden|do not have permission|AccessDenied/i.test(msg(e))
const UPLOAD_TIMEOUT = 15 * 60_000

// ------------------------------------------------------------------ REST through "Send an HTTP request to SharePoint"
/** Every REST call made in this session, newest last (Diagnostics + the write-once test). */
export const restLog: string[] = []
const unwrap = (d: any): any => {
  let v = d
  if (typeof v === 'string') { try { v = JSON.parse(v) } catch { return v } }
  if (v && typeof v === 'object' && v.body !== undefined && (v.statusCode !== undefined || v.headers !== undefined)) v = typeof v.body === 'string' ? unwrap(v.body) : v.body
  if (v && typeof v === 'object' && v.d !== undefined && Object.keys(v).length === 1) v = v.d
  return v
}
export async function rest<T = any>(site: string, method: 'GET' | 'POST', uri: string, body?: unknown, contentType = 'application/json;odata=verbose'): Promise<T> {
  const op = need('httpRequest')
  const headers: Record<string, string> = { accept: 'application/json;odata=nometadata', ...(body !== undefined ? { 'content-type': contentType } : {}) }
  const refused = checkRest({ method, uri, headers })
  if (refused) throw new ConnectorError(`Refused before sending: ${method} ${uri} - ${refused}.`)
  restLog.push(`${method} ${uri.split('?')[0]}`)
  if (restLog.length > 400) restLog.splice(0, restLog.length - 400)
  const d = await call(op, { params: { dataset: site }, body: { method, uri, headers, ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) } })
  return unwrap(d) as T
}
const folderRef = (site: string, rel: string) => `_api/web/GetFolderByServerRelativePath(decodedurl=${restQuote(serverRelative(site, rel))})`
const fileRef = (site: string, rel: string) => `_api/web/GetFileByServerRelativePath(decodedurl=${restQuote(serverRelative(site, rel))})`

// ------------------------------------------------------------------ sites and libraries
export interface Site { url: string; title: string }
export interface Library { title: string; path: string; id: string }

/** Sites the connection offers (GetDataSets). This is usually a short list of recent / followed sites, so the wizard also takes a pasted address. */
export async function listSites(): Promise<Site[]> {
  const op = bound('sites')
  if (!op) return []
  const list = asList(await call(op, {}))
  const seen = new Set<string>()
  return list.map((x: any) => ({ url: String(x?.Name ?? x?.name ?? x?.Url ?? x?.url ?? '').replace(/\/+$/, ''), title: String(x?.DisplayName ?? x?.displayName ?? x?.Title ?? '') }))
    .filter((s) => /^https:\/\//i.test(s.url) && !seen.has(s.url.toLowerCase()) && !!seen.add(s.url.toLowerCase()))
    .map((s) => ({ ...s, title: s.title || s.url.split('/').pop() || s.url }))
}
/** Title of a site the user typed in; throws a readable message when it cannot be opened. */
export async function siteTitle(site: string): Promise<string> {
  if (!restAvailable) return site.split('/').pop() || site
  const w = await rest<any>(site, 'GET', '_api/web?$select=Title,Url')
  return String(w?.Title ?? w?.title ?? '') || site.split('/').pop() || site
}
const SYSTEM_LIBS = /^(form templates|site assets|style library|site pages|teams wiki data|preservation hold library)$/i
const libOf = (site: string, x: any): Library => {
  const sr = String(x?.RootFolder?.ServerRelativeUrl ?? '')
  const base = sitePath(site)
  const title = String(x?.Title ?? x?.DisplayName ?? x?.displayName ?? x?.Name ?? '')
  return { title, id: String(x?.Id ?? x?.id ?? x?.Name ?? ''), path: sr ? normPath(sr.toLowerCase().startsWith(base.toLowerCase()) ? sr.slice(base.length) : sr) : normPath(title) }
}
export async function listLibraries(site: string): Promise<Library[]> {
  if (restAvailable) {
    const d = await rest<any>(site, 'GET', `_api/web/lists?$filter=${encodeURIComponent('BaseTemplate eq 101 and Hidden eq false')}&$select=Title,Id,RootFolder/ServerRelativeUrl&$expand=RootFolder`)
    return asList(d).map((x) => libOf(site, x)).filter((l) => l.title && !SYSTEM_LIBS.test(l.title)).sort((a, b) => a.title.localeCompare(b.title))
  }
  const op = bound('libraries')
  if (!op) throw new Error('This deployment can neither list libraries (GetAllTables) nor send REST requests - type the library name instead.')
  return asList(await call(op, { params: { dataset: site } })).map((x) => libOf(site, x)).filter((l) => l.title && !SYSTEM_LIBS.test(l.title)).sort((a, b) => a.title.localeCompare(b.title))
}
export async function libraryByTitle(site: string, title: string): Promise<Library | null> {
  if (!restAvailable) return null
  try { const l = libOf(site, await rest<any>(site, 'GET', `_api/web/lists/getbytitle(${restQuote(title)})?$select=Title,Id,BaseTemplate,RootFolder/ServerRelativeUrl&$expand=RootFolder`)); return l.title ? l : null }
  catch (e) { if (is404(e)) return null; throw e }
}
/** One click: a document library (BaseTemplate 101). Needs "Manage Lists" on the site, i.e. a site owner. */
export async function createLibrary(site: string, title: string): Promise<Library> {
  if (!restAvailable) throw new Error('Creating a library needs the SharePoint action "Send an HTTP request to SharePoint", which is not part of this deployment. Ask a site owner to create a document library, then choose it here.')
  try {
    await rest(site, 'POST', '_api/web/lists', { __metadata: { type: 'SP.List' }, AllowContentTypes: true, BaseTemplate: 101, ContentTypesEnabled: false, Description: 'Screen recordings saved by the Screen Recorder app. Write-once: recordings are permanent records.', Title: title })
  } catch (e) {
    if (isConflict(e)) log(`library "${title}" exists already - using it`)
    else if (isDenied(e)) throw new Error(`You are not allowed to create a library on this site (${msg(e).slice(0, 140)}). Only site owners can. Ask an owner of the site to create a document library called "${title}" - or pick a site you own - then come back and choose "Use an existing library".`)
    else throw new Error(`SharePoint did not create the library: ${msg(e)}`)
  }
  const lib = await libraryByTitle(site, title)
  if (!lib) throw new Error(`The library "${title}" was requested but cannot be found on the site yet. Wait a moment and choose "Use an existing library".`)
  return lib
}

// ------------------------------------------------------------------ files
export interface FileEntry { id: string; name: string; path: string; size: number; modified: string; itemId?: number }
const entry = (m: any): FileEntry => ({
  id: String(m?.Id ?? m?.id ?? ''), name: String(m?.Name ?? m?.name ?? m?.DisplayName ?? ''), path: String(m?.Path ?? m?.path ?? ''),
  size: Number(m?.Size ?? m?.size ?? m?.Length ?? 0), modified: String(m?.LastModified ?? m?.lastModified ?? m?.TimeLastModified ?? ''),
  itemId: Number(m?.ItemId ?? m?.itemId ?? m?.ListItemAllFields?.Id ?? 0) || undefined,
})

/** Properties of a file by path; null when it is not there. */
export async function fileProps(site: string, rel: string): Promise<FileEntry | null> {
  if (restAvailable) {
    try { const f = await rest<any>(site, 'GET', `${fileRef(site, rel)}?$select=Name,Length,TimeLastModified,ListItemAllFields/Id&$expand=ListItemAllFields`); return { ...entry(f), path: normPath(rel), name: String(f?.Name ?? rel.split('/').pop()) } }
    catch (e) { if (is404(e)) return null; throw e }
  }
  const op = bound('metaByPath')
  if (!op) return null
  try { const m = entry(await call(op, { params: { dataset: site, path: normPath(rel), queryParametersSingleEncoded: true } })); return m.id || m.size ? m : null }
  catch (e) { if (is404(e)) return null; throw e }
}

const madeFolders = new Set<string>()
/** Creates the folders of `rel` below the library root one by one (only needed when CreateFile does not do it itself). */
async function ensureFolders(site: string, rel: string): Promise<void> {
  if (!restAvailable) return
  const seg = normPath(rel).split('/').filter(Boolean)
  for (let i = 2; i <= seg.length; i++) {
    const p = '/' + seg.slice(0, i).join('/')
    const key = `${site}|${p}`.toLowerCase()
    if (madeFolders.has(key)) continue
    try { await rest(site, 'POST', '_api/web/folders', { __metadata: { type: 'SP.Folder' }, ServerRelativeUrl: serverRelative(site, p) }) }
    catch (e) { if (!isConflict(e)) log(`folder ${p}: ${msg(e).slice(0, 140)}`) }
    madeFolders.add(key)
  }
}

export class UploadMismatch extends Error {}
/**
 * Adds ONE new file. Never replaces: a name that exists already is an error (isConflict).
 * The size SharePoint reports is compared with what was sent; a difference throws UploadMismatch.
 */
export async function createFile(site: string, folder: string, name: string, blob: Blob): Promise<FileEntry> {
  const op = need('createFile')
  const dir = normPath(folder), rel = `${dir}/${name}`
  const b64 = await blobToBase64(blob)
  const send = () => call(op, { params: { dataset: site, folderPath: dir, name, queryParametersSingleEncoded: true }, body: b64, timeoutMs: UPLOAD_TIMEOUT })
  let made: FileEntry
  try { made = entry(await send()) }
  catch (e) {
    if (isConflict(e) || isDenied(e) || !restAvailable) throw e
    log(`CreateFile ${name} failed (${msg(e).slice(0, 120)}) - making sure the folder ${dir} exists, then once more`)
    await ensureFolders(site, dir)
    made = entry(await send())
  }
  let stored: number | null = made.size > 0 ? made.size : null
  if (stored === null || !made.itemId) {
    const p = await fileProps(site, rel).catch(() => null)
    if (p) { stored = stored ?? (p.size > 0 ? p.size : null); made = { ...made, itemId: made.itemId ?? p.itemId, id: made.id || p.id } }
  }
  if (stored !== null && stored !== blob.size) {
    const text = looksTextEncoded(stored, blob.size)
    noteCheck(name, blob.size, stored, text ? 'stored as base64 text' : 'size mismatch')
    log(`upload check FAILED for ${name}: sent ${blob.size} bytes, SharePoint stored ${stored}`)
    throw new UploadMismatch(`SharePoint stored ${stored} bytes for a ${blob.size}-byte file${text ? ' (the base64 text instead of the bytes)' : ''}. The copy in SharePoint is not valid and was NOT accepted as the record; your recording is safe on this device. Please send Diagnostics > Copy diagnostics to your administrator.`)
  }
  noteCheck(name, blob.size, stored, stored === null ? 'SharePoint did not report a size - not verified' : 'stored byte for byte (size)')
  if (stored !== null) log(`upload check OK for ${name}: ${stored} bytes`)
  return { ...made, name, path: rel, size: stored ?? blob.size }
}

/** Raw content of a file by path; null when it does not exist. */
export async function readByPath(site: string, rel: string): Promise<unknown | null> {
  const byPath = bound('getContentByPath')
  const path = normPath(rel)
  if (byPath) {
    try { return await call(byPath, { params: { dataset: site, path, inferContentType: false, queryParametersSingleEncoded: true }, timeoutMs: UPLOAD_TIMEOUT }) }
    catch (e) { if (is404(e)) return null; if (!bound('getContent')) throw e; log(`GetFileContentByPath ${path}: ${msg(e).slice(0, 120)} - trying by id`) }
  }
  const byId = bound('getContent'), meta = bound('metaByPath')
  if (!byId || !meta) { if (!byPath) throw new Error('No operation to read files is available (GetFileContentByPath).'); return null }
  try {
    const m = entry(await call(meta, { params: { dataset: site, path, queryParametersSingleEncoded: true } }))
    return m.id ? await call(byId, { params: { dataset: site, id: m.id, inferContentType: false }, timeoutMs: UPLOAD_TIMEOUT }) : null
  } catch (e) { if (is404(e)) return null; throw e }
}

export interface Listing { files: FileEntry[]; folders: string[]; exists: boolean; via: string }
/** Files and sub-folder names of one folder. */
export async function listFolder(site: string, folder: string): Promise<Listing> {
  const dir = normPath(folder)
  if (restAvailable) {
    try {
      const d = await rest<any>(site, 'GET', `${folderRef(site, dir)}?$select=Name,Folders/Name,Files/Name,Files/Length,Files/TimeLastModified&$expand=Folders,Files`)
      return { exists: true, via: 'REST', folders: asList(d?.Folders).map((f: any) => String(f?.Name ?? '')).filter((n) => n && n !== 'Forms'), files: asList(d?.Files).map((f: any) => ({ ...entry(f), path: `${dir}/${String(f?.Name ?? '')}` })) }
    } catch (e) { if (is404(e)) return { exists: false, via: 'REST', files: [], folders: [] }; throw e }
  }
  const byPath = bound('folderByPath') ?? bound('metaByPath'), lister = bound('listFolder')
  if (!byPath || !lister) throw new Error('Folders cannot be listed in this deployment ("Send an HTTP request to SharePoint" and ListFolder are both missing).')
  let id = ''
  try { id = entry(await call(byPath, { params: { dataset: site, path: dir, queryParametersSingleEncoded: true } })).id }
  catch (e) { if (is404(e)) return { exists: false, via: byPath.op, files: [], folders: [] }; throw e }
  if (!id) return { exists: false, via: byPath.op, files: [], folders: [] }
  const all = asList(await call(lister, { params: { dataset: site, id } }))
  return { exists: true, via: `${byPath.op} -> ${lister.op}`, folders: all.filter((m: any) => m?.IsFolder ?? m?.isFolder).map((m: any) => String(m?.Name ?? m?.DisplayName ?? '')), files: all.filter((m: any) => !(m?.IsFolder ?? m?.isFolder)).map((m: any) => ({ ...entry(m), path: `${dir}/${String(m?.Name ?? '')}` })) }
}

const helperLocked = new Set<string>()
/**
 * Create-or-replace a HELPER file (index, settings, playlists, marker). Its name must start with "_": records can
 * never be written through this function. Replacing needs the REST action; without it the file can only be created
 * once and later changes stay on the device.
 */
export async function writeHelper(site: string, folder: string, name: string, text: string): Promise<boolean> {
  if (!isHelperName(name)) throw new Error(`"${name}" is not a helper file - records are never overwritten.`)
  const dir = normPath(folder), key = `${site}|${dir}/${name}`.toLowerCase()
  if (restAvailable) {
    try { await rest(site, 'POST', `${folderRef(site, dir)}/Files/add(url=${restQuote(name)},overwrite=true)`, text, 'application/json'); return true }
    catch (e) { if (!is404(e)) throw e }      // the folder does not exist yet: CreateFile makes it
  }
  if (helperLocked.has(key)) return false
  try { await createFile(site, dir, name, new Blob([text], { type: 'application/json' })); return true }
  catch (e) {
    if (!isConflict(e)) throw e
    if (restAvailable) { await rest(site, 'POST', `${folderRef(site, dir)}/Files/add(url=${restQuote(name)},overwrite=true)`, text, 'application/json'); return true }
    helperLocked.add(key)
    log(`${name} exists and cannot be replaced without "Send an HTTP request to SharePoint" - keeping the newer copy on this device only`)
    return false
  }
}

// ------------------------------------------------------------------ sharing link (best effort) and retention label (best effort)
/**
 * A sharing link for a library item. BEST EFFORT, two routes:
 *  1. the connector action CreateSharingLink (body {type, scope}; the wrapped form {permission:{...}} is tried too),
 *  2. SharePoint REST `.../items(<id>)/ShareLink` (linkKind 2 = organization view, 3 = organization edit,
 *     4 = anyone view, 5 = anyone edit).
 * Neither answer shape could be checked against a tenant; the error lists what was tried. The direct file address
 * (lib/spUrl.ts) always works for people who can open the library and is what "Copy link" uses by default.
 */
export async function sharingLink(site: string, lib: { title: string; id: string }, itemId: number, scope: 'Organization' | 'Anonymous', type: 'View' | 'Edit'): Promise<string> {
  const read = (d: any): string => {
    const url = d?.link?.webUrl ?? d?.Link?.WebUrl ?? d?.webUrl ?? d?.WebUrl ?? d?.sharingLinkInfo?.Url ?? d?.body?.link?.webUrl ?? d?.url ?? (typeof d === 'string' ? d : '')
    return url && /^https:\/\//i.test(String(url)) ? String(url) : ''
  }
  const tried: string[] = []
  const op = bound('sharingLink')
  if (op) {
    const v = { type: type.toLowerCase(), scope: scope.toLowerCase() }
    for (const body of [v, { permission: v }]) {
      try { const url = read(await call(op, { params: { dataset: site, table: lib.id || lib.title, id: itemId }, body })); if (url) return url; tried.push(`${op.op} ${JSON.stringify(body)} -> no link in the answer`) }
      catch (e) { tried.push(`${op.op} ${JSON.stringify(body)} -> ${msg(e).slice(0, 200)}`) }
    }
  } else tried.push('CreateSharingLink is not part of this deployment')
  if (restAvailable) {
    const linkKind = scope === 'Organization' ? (type === 'Edit' ? 3 : 2) : type === 'Edit' ? 5 : 4
    try {
      const url = read(await rest<any>(site, 'POST', `_api/web/lists/getbytitle(${restQuote(lib.title)})/items(${itemId})/ShareLink`, { request: { createLink: true, settings: { linkKind, expiration: null, role: type === 'Edit' ? 2 : 1, restrictShareMembership: false, updatePassword: false, password: '', scope: scope === 'Organization' ? 1 : 0 } } }, 'application/json;odata=nometadata'))
      if (url) return url
      tried.push('REST ShareLink -> no link in the answer')
    } catch (e) { tried.push(`REST ShareLink -> ${msg(e).slice(0, 200)}`) }
  }
  throw new Error(`SharePoint did not create a ${type.toLowerCase()} link for ${scope === 'Organization' ? 'your organization' : 'anyone'}. ${tried.join(' | ')}. Your organization's sharing policy may not allow this kind of link - the direct link and "Share in SharePoint" always work for people who can open the library.`)
}

/**
 * Applies a Purview retention label to a library item. BEST EFFORT: this is SharePoint's `SetComplianceTag` item
 * method with the body the SharePoint web UI sends; it is not a documented, versioned API, and it could not be
 * tried against a tenant. The label must be published to the site. Real enforcement is the label policy itself.
 */
export async function setRetentionLabel(site: string, libraryTitle: string, itemId: number, label: string): Promise<void> {
  await rest(site, 'POST', `_api/web/lists/getbytitle(${restQuote(libraryTitle)})/items(${itemId})/SetComplianceTag`,
    { complianceTag: label, isTagPolicyHold: false, isTagPolicyRecord: false, isEventBasedTag: false, isTagSuperLock: false, isUnlockedAsDefault: false }, 'application/json;odata=nometadata')
}

// ------------------------------------------------------------------ Office 365
export const mailAvailable = hasConnectors && !!bound('sendMail')
export async function sendMail(to: string, subject: string, html: string): Promise<void> {
  await call(need('sendMail'), { body: { To: to.replace(/[,\s]+/g, ';'), Subject: subject, Body: html, Importance: 'Normal' } })
}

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
    } catch (e) { log(`calendar: could not list calendars (${msg(e).slice(0, 120)}) - using "Calendar"`) }
  }
  const from = new Date(); from.setHours(0, 0, 0, 0)
  const to = new Date(from.getTime() + 86400_000)
  const a = from.toISOString(), b = to.toISOString()
  const d = await call(op, { params: { calendarId, table: calendarId, startDateTimeOffset: a, endDateTimeOffset: b, startDateTimeUtc: a, endDateTimeUtc: b, startDateTime: a, endDateTime: b, $top: 50, $orderby: 'start/dateTime' } })
  const when = (x: any): string => { const v = typeof x === 'object' && x ? x.dateTime ?? x.DateTime : x; if (!v) return ''; const s = String(v); const t = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : s + 'Z'); return isNaN(t.getTime()) ? '' : t.toISOString() }
  const people = (x: any): string[] => (Array.isArray(x) ? x.map((p) => String(p?.emailAddress?.address ?? p?.address ?? p ?? '')) : String(x ?? '').split(/[;,]/)).map((s) => s.trim()).filter((s) => /^[^\s@]+@[^\s@]+$/.test(s))
  return asList(d).map((e: any) => ({
    subject: String(e?.subject ?? e?.Subject ?? '(no subject)'),
    start: when(e?.start ?? e?.Start), end: when(e?.end ?? e?.End),
    attendees: [...new Set([...people(e?.requiredAttendees ?? e?.RequiredAttendees), ...people(e?.optionalAttendees ?? e?.OptionalAttendees), ...people(e?.attendees)])].slice(0, 60),
    organizer: String(e?.organizer?.emailAddress?.address ?? e?.organizer ?? e?.Organizer ?? ''),
  })).filter((e) => e.start).sort((x, y) => x.start.localeCompare(y.start))
}
