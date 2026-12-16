/**
 * The recording library of ONE user.
 *
 * Source of truth:
 *   - OneDrive bound  : the user's own OneDrive folder. `<folder>/library.json` (an index of all metadata, read by
 *                       path - no folder listing needed) is loaded first, then reconciled with the folder listing
 *                       and the per-recording `<id>.json` sidecars. IndexedDB / localStorage are only a cache, so a
 *                       reload with wiped browser storage brings everything back.
 *   - Local mode      : IndexedDB (`vr-<userId>`).
 * Only recordings whose owner is the signed-in user are ever shown.
 */
import type { LinkScope, LinkType, Recording } from '../types'
import { audit } from '../lib/audit'
import { db } from '../lib/db'
import { fmtSize } from '../lib/format'
import { log } from '../lib/oplog'
import { cleanFolder, settingsStore } from '../lib/settings'
import { createStore } from '../lib/store'
import { toast } from '../lib/toast'
import * as cloud from './cloud'
import { hydrateCloudState } from './cloudstate'
import { bound } from './connector'
import { currentUserId, userStore } from './identity'
import { uniqueIdFromETag } from '../lib/onedriveUrl'
import { learnOneDriveBase } from './onedrive'
import { hydratePlaylists } from './playlists'

export { displayUser, userStore } from './identity'

export type StorageMode = 'local' | 'cloud' | 'offline' | 'error'
export interface LibraryState {
  items: Recording[]
  loading: boolean      // nothing to show yet (first load)
  syncing: boolean      // talking to OneDrive
  mode: StorageMode
  cloudError: string
  syncDetail: string    // how the last sync got its data (shown in Diagnostics)
  lastSync: string
  storageError: string  // IndexedDB unavailable
}
const fresh = (): LibraryState => ({ items: [], loading: true, syncing: false, mode: cloud.cloudAvailable ? 'cloud' : 'local', cloudError: '', syncDetail: '', lastSync: '', storageError: '' })
export const libraryStore = createStore<LibraryState>(fresh())

type Row = Recording & { cloudStamp?: string }
const RESERVED = new Set(['library.json', 'settings.json', 'audit.json', 'playlists.json'])
const errText = (e: unknown) => String((e as Error)?.message ?? e)
const items = () => libraryStore.get().items as Row[]
const find = (id: string) => items().find((r) => r.id === id)
const setItems = (next: Row[]) => libraryStore.set((s) => ({ ...s, items: [...next].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }))
const folderNow = () => cleanFolder(settingsStore.get().folder)
const cache = (r: Row) => db.putMeta(r).catch(() => undefined)

/** Mine = recorded by the signed-in user. Items without an owner are adopted (they can only come from this user's own OneDrive folder or own database). */
const mine = (r: { ownerId?: string }) => !r.ownerId || r.ownerId === currentUserId()
const adopt = <T extends Partial<Recording>>(r: T): T => (r.ownerId ? r : { ...r, ownerId: currentUserId(), ownerUpn: userStore.get().upn })

async function patch(id: string, p: Partial<Row>): Promise<Row | undefined> {
  const cur = find(id)
  if (!cur) return undefined
  const next = { ...cur, ...p }
  setItems(items().map((r) => (r.id === id ? next : r)))
  await cache(next)
  return next
}

const strip = (r: Row, keepThumb: boolean) => {
  const { hasLocal: _h, status: _s, note: _n, cloudStamp: _c, thumb, ...rest } = r
  void _h; void _s; void _n; void _c
  return keepThumb ? { ...rest, thumb } : rest
}
const sidecarBlob = (r: Row): Blob => new Blob([JSON.stringify({ schema: 'video-recorder/2', ...strip(r, true) }, null, 1)], { type: 'application/json' })

function fromCloud(meta: Partial<Recording>, id: string, folder: string, cur: Row | undefined): Row {
  const ext = String(meta.ext ?? cur?.ext ?? 'webm')
  return adopt({
    id, title: String(meta.title ?? id), description: String(meta.description ?? ''), tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
    category: meta.category ?? 'Other', sharing: meta.sharing === 'org' ? 'org' : 'private', createdAt: String(meta.createdAt ?? new Date().toISOString()),
    durationMs: Number(meta.durationMs ?? 0), size: Number(meta.size ?? 0), mime: String(meta.mime ?? 'video/webm'), ext,
    width: Number(meta.width ?? 0), height: Number(meta.height ?? 0),
    thumb: typeof meta.thumb === 'string' && meta.thumb.startsWith('data:image/') ? meta.thumb : cur?.thumb,
    owner: { name: String(meta.owner?.name ?? ''), email: String(meta.owner?.email ?? '') }, ownerId: String(meta.ownerId ?? ''), ownerUpn: String(meta.ownerUpn ?? ''),
    bookmarks: Array.isArray(meta.bookmarks) ? meta.bookmarks.filter((b) => b && Number.isFinite(b.t)).map((b) => ({ t: Number(b.t), label: String(b.label ?? '') })) : undefined,
    notes: Array.isArray(meta.notes) ? meta.notes.filter((n) => n && Number.isFinite(n.t)).slice(0, 500).map((n) => ({ id: String(n.id ?? `${n.t}-${n.at}`), t: Number(n.t), text: String(n.text ?? '').slice(0, 500), emoji: n.emoji ? String(n.emoji).slice(0, 8) : undefined, at: String(n.at ?? '') })) : undefined,
    transcript: Array.isArray(meta.transcript) ? meta.transcript.filter((b) => b && Number.isFinite(b.t)).map((b) => ({ t: Number(b.t), text: String(b.text ?? '') })) : undefined,
    favorite: !!meta.favorite, collection: meta.collection ? String(meta.collection) : undefined,
    replyTo: meta.replyTo ? String(meta.replyTo) : undefined, meeting: meta.meeting ? String(meta.meeting) : undefined,
    attendees: Array.isArray(meta.attendees) ? meta.attendees.map(String).filter((a) => /^[^\s@]+@[^\s@]+$/.test(a)).slice(0, 60) : undefined,
    cloud: {
      fileId: meta.cloud?.fileId ?? cur?.cloud?.fileId ?? '', path: meta.cloud?.path ?? `${folder}/${id}.${ext}`, sidecarId: meta.cloud?.sidecarId ?? cur?.cloud?.sidecarId, shareUrl: meta.cloud?.shareUrl,
      shareScope: meta.cloud?.shareScope, shareType: meta.cloud?.shareType, sharedAt: meta.cloud?.sharedAt, webUrl: meta.cloud?.webUrl ?? cur?.cloud?.webUrl, uniqueId: meta.cloud?.uniqueId ?? cur?.cloud?.uniqueId,
      links: meta.cloud?.links && typeof meta.cloud.links === 'object' ? meta.cloud.links : undefined,
    },
    hasLocal: cur?.hasLocal ?? false, status: 'cloud', cloudStamp: cur?.cloudStamp,
  })
}

// ------------------------------------------------------------------ startup / user switch
let generation = 0
/** (Re)loads the library for the current user. Call after the user is known, and again if the user changes. */
export async function initLibrary() {
  const gen = ++generation
  blobCache.clear(); cloud.resetCloudCaches(); clearTimeout(indexTimer); indexDirty = false
  libraryStore.set(fresh())
  try {
    const rows = ((await db.allMeta()) as Row[]).filter(mine).map(adopt)
    const local = new Set((await db.blobKeys().catch(() => [])).map(String))
    for (const r of rows) {
      r.hasLocal = local.has(r.id)
      // An upload that was running when the tab closed did not finish.
      if (r.status === 'uploading') { r.status = 'failed'; r.note = 'Upload was interrupted - press Retry.'; await cache(r) }
    }
    if (gen !== generation) return
    setItems(rows)
  } catch (e) {
    libraryStore.set((s) => ({ ...s, storageError: `Local storage (IndexedDB) is not available: ${errText(e)}` }))
    log(`IndexedDB failed: ${errText(e)}`)
  }
  if (!cloud.cloudAvailable) { libraryStore.set((s) => ({ ...s, loading: false })); await retentionCleanup(); return }
  libraryStore.set((s) => ({ ...s, loading: s.items.length === 0, syncing: true }))
  await hydrateCloudState()                      // settings first: they may point to another folder
  if (gen !== generation) return
  void hydratePlaylists()
  await refreshLibrary()
  await retentionCleanup()
}

// ------------------------------------------------------------------ cloud sync
interface IndexFile { schema: string; updatedAt: string; ownerId: string; ownerUpn: string; files?: Record<string, string>; items: Partial<Recording>[] }

let refreshing: Promise<void> | null = null
export function refreshLibrary(announce = false): Promise<void> {
  if (!cloud.cloudAvailable) return Promise.resolve()
  return (refreshing ??= doRefresh(announce).finally(() => { refreshing = null }))
}

async function doRefresh(announce: boolean) {
  const gen = generation
  libraryStore.set((s) => ({ ...s, syncing: true }))
  const folder = folderNow()
  const steps: string[] = []
  let changed = false, added = 0
  try {
    // 1. the index, by path
    let index: IndexFile | null = null
    let indexErr = ''
    try {
      const raw = await cloud.readByPath(`${folder}/library.json`)
      if (raw != null) index = await cloud.toJson<IndexFile>(raw)
      if (index && !Array.isArray(index.items)) index = null
      steps.push(index ? `index: ${index.items.length} entries from library.json` : 'index: no library.json yet')
    } catch (e) { indexErr = errText(e); steps.push(`index: could not be read (${indexErr.slice(0, 120)})`) }
    if (gen !== generation) return
    if (index) {
      for (const [name, id] of Object.entries(index.files ?? {})) cloud.rememberFileId(`${folder}/${name}`, id)
      const ids = new Set<string>()
      let rows = items()
      for (const m of index.items) {
        if (!m?.id || !mine(m)) continue
        ids.add(m.id)
        const cur = rows.find((r) => r.id === m.id)
        if (cur?.status === 'uploading') continue
        const row = fromCloud(m, m.id, folder, cur)
        rows = cur ? rows.map((r) => (r.id === m.id ? row : r)) : [...rows, row]
        void cache(row)
      }
      setItems(rows)
      libraryStore.set((s) => ({ ...s, loading: false }))
    }

    // 2. the folder itself
    let listing: cloud.Listing | null = null
    let listErr = ''
    try { listing = await cloud.listFolder(folder); steps.push(`listing: ${listing.exists ? `${listing.entries.length} entries via ${listing.via}` : 'folder does not exist yet'}`) }
    catch (e) { listErr = errText(e); steps.push('listing: not available - relying on library.json') ; log(`sync: ${listErr}`) }
    if (gen !== generation) return

    if (listing) {
      const sidecars = listing.entries.filter((e) => !e.isFolder && /\.json$/i.test(e.name) && !RESERVED.has(e.name.toLowerCase()))
      const videos = new Map(listing.entries.filter((e) => !e.isFolder && !/\.json$/i.test(e.name)).map((e) => [e.name.replace(/\.[^.]+$/, ''), e]))
      for (const e of listing.entries) if (!e.isFolder && e.id) cloud.rememberFileId(`${folder}/${e.name}`, e.id)
      const seen = new Set<string>()
      const queue = [...sidecars]
      const worker = async () => {
        for (let sc = queue.shift(); sc; sc = queue.shift()) {
          const id = sc.name.replace(/\.json$/i, '')
          seen.add(id)
          const cur = find(id)
          const video = videos.get(id)
          if (cur?.status === 'uploading') continue
          if (cur && cur.status === 'cloud' && cur.thumb !== undefined && (!sc.modified || cur.cloudStamp === sc.modified)) {
            // known and unchanged: only make sure the ids are current
            if (cur.cloud && (cur.cloud.sidecarId !== sc.id || (video && cur.cloud.fileId !== video.id))) await patch(id, { cloud: { ...cur.cloud, sidecarId: sc.id, fileId: video?.id ?? cur.cloud.fileId } })
            continue
          }
          try {
            const meta = await cloud.toJson<Partial<Recording>>(await cloud.getContent(sc.id, `${folder}/${sc.name}`))
            if (!meta || typeof meta !== 'object' || !meta.id) throw new Error('not a Video Recorder sidecar')
            if (!mine(meta)) { log(`sync: ${sc.name} belongs to another user (${meta.ownerUpn || meta.ownerId}) - ignored`); continue }
            if (gen !== generation) return
            const row = fromCloud({ ...meta, size: meta.size ?? video?.size }, id, folder, find(id))
            row.cloud = { ...row.cloud!, sidecarId: sc.id, fileId: video?.id ?? row.cloud!.fileId }
            row.cloudStamp = sc.modified || undefined
            if (row.thumb === undefined) row.thumb = ''          // sidecar read: do not fetch it again just for the thumbnail
            if (!cur) { added++; changed = true }
            setItems(find(id) ? items().map((r) => (r.id === id ? row : r)) : [...items(), row])
            await cache(row)
          } catch (e) { log(`sync: skipped ${sc.name}: ${errText(e)}`) }
        }
      }
      await Promise.all([worker(), worker(), worker()])
      if (gen !== generation) return
      // In the index / cache but no longer in the folder (deleted elsewhere, or the folder setting changed).
      for (const r of items()) {
        if (r.status !== 'cloud' || seen.has(r.id)) continue
        changed = true
        if (r.hasLocal) await patch(r.id, { status: 'local', cloud: undefined, cloudStamp: undefined, note: 'No longer in the OneDrive folder - only the local copy remains.' })
        else { setItems(items().filter((x) => x.id !== r.id)); await db.delMeta(r.id).catch(() => undefined) }
      }
      if (!index && seen.size) changed = true
    } else if (index) {
      // No listing: the index is authoritative for what is in the cloud.
      const ids = new Set(index.items.map((m) => m?.id))
      for (const r of items()) {
        if (r.status !== 'cloud' || ids.has(r.id)) continue
        if (r.hasLocal) await patch(r.id, { status: 'local', cloud: undefined, note: 'Not in the OneDrive index - only the local copy remains.' })
        else { setItems(items().filter((x) => x.id !== r.id)); await db.delMeta(r.id).catch(() => undefined) }
      }
      void lazyThumbs(gen)
    } else {
      throw new Error(`OneDrive could not be read. Index: ${indexErr || 'missing'}. ${listErr}`)
    }

    libraryStore.set((s) => ({ ...s, mode: 'cloud', cloudError: '', syncDetail: steps.join(' · '), lastSync: new Date().toISOString() }))
    log(`sync: ${steps.join(' · ')} -> ${items().filter((r) => r.status === 'cloud').length} cloud recordings`)
    if (changed) scheduleIndexWrite()
    if (announce) toast(added ? `Library refreshed - ${added} new recording${added === 1 ? '' : 's'}` : 'Library is up to date', 'ok')
  } catch (e) {
    const msg = errText(e)
    const offline = /timed out|failed to fetch|network|offline/i.test(msg)
    const first = libraryStore.get().mode === 'cloud'
    libraryStore.set((s) => ({ ...s, mode: offline ? 'offline' : 'error', cloudError: msg, syncDetail: steps.join(' · ') }))
    log(`sync FAILED: ${msg}`)
    if (first || announce) toast(`${offline ? 'OneDrive is not reachable' : 'OneDrive sync failed'} - showing what is cached on this device. ${msg.slice(0, 220)}`, 'err')
  } finally {
    if (gen === generation) libraryStore.set((s) => ({ ...s, syncing: false, loading: false }))
  }
}

/** Thumbnails are not in the index: fetch the sidecars (by path) in the background. */
async function lazyThumbs(gen: number) {
  const queue = items().filter((r) => r.status === 'cloud' && r.thumb === undefined).map((r) => r.id)
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const r = find(id)
      if (!r?.cloud || gen !== generation) return
      try {
        const side = `${r.cloud.path.replace(/\/[^/]+$/, '')}/${id}.json`
        const meta = await cloud.toJson<Partial<Recording>>(await cloud.getContent(r.cloud.sidecarId ?? '', side))
        await patch(id, { thumb: typeof meta.thumb === 'string' && meta.thumb.startsWith('data:image/') ? meta.thumb : '' })
      } catch (e) { log(`thumbnail for ${id}: ${errText(e).slice(0, 120)}`); await patch(id, { thumb: '' }) }
    }
  }
  await Promise.all([worker(), worker(), worker()])
}

// ---- library.json: rewritten (debounced, serialised) after every save / edit / delete ----
let indexTimer: ReturnType<typeof setTimeout> | undefined
let indexDirty = false
let indexWriting: Promise<void> = Promise.resolve()
export function scheduleIndexWrite() {
  if (!cloud.cloudAvailable) return
  indexDirty = true
  clearTimeout(indexTimer)
  indexTimer = setTimeout(() => { void flushIndex() }, 700)
}
/** Resolves when the index in OneDrive reflects the current library. */
export function flushIndex(): Promise<void> {
  clearTimeout(indexTimer)
  indexWriting = indexWriting.then(async () => {
    if (!indexDirty) return
    indexDirty = false
    const gen = generation
    const folder = folderNow()
    const build = (): Blob => {
      const files: Record<string, string> = {}
      for (const n of RESERVED) { const id = cloud.knownFileId(`${folder}/${n}`); if (id) files[n] = id }
      const u = userStore.get()
      const body: IndexFile = { schema: 'video-recorder-index/1', updatedAt: new Date().toISOString(), ownerId: u.id, ownerUpn: u.upn, files, items: items().filter((r) => r.status === 'cloud' && r.cloud).map((r) => strip(r, false)) }
      return new Blob([JSON.stringify(body)], { type: 'application/json' })
    }
    try {
      const knewId = !!cloud.knownFileId(`${folder}/library.json`)
      await cloud.writeByPath(folder, 'library.json', build())
      if (!knewId && gen === generation) await cloud.writeByPath(folder, 'library.json', build())   // now it can carry its own file id
      log(`index: library.json written (${items().filter((r) => r.status === 'cloud').length} entries)`)
    } catch (e) { indexDirty = true; log(`index: write failed - ${errText(e)}`) }
  })
  return indexWriting
}

async function writeSidecar(r: Row): Promise<Row> {
  const folder = r.cloud?.path ? r.cloud.path.replace(/\/[^/]+$/, '') : folderNow()
  if (r.cloud?.sidecarId) cloud.rememberFileId(`${folder}/${r.id}.json`, r.cloud.sidecarId)
  const id = await cloud.writeByPath(folder, `${r.id}.json`, sidecarBlob(r))
  scheduleIndexWrite()
  return (await patch(r.id, { cloud: { ...r.cloud!, sidecarId: id }, cloudStamp: undefined })) ?? r
}

// ------------------------------------------------------------------ actions
export async function saveNewRecording(rec: Recording, blob: Blob): Promise<void> {
  if (!blob.size) throw new Error('The recording is empty - nothing was saved.')
  const row: Row = adopt({ ...rec, hasLocal: true, status: 'local' })
  await db.putBlob(row.id, blob)
  await db.putMeta(row)
  setItems([...items(), row])
  audit('recorded', row.title, `${fmtSize(row.size)} · ${Math.round(row.durationMs / 1000)} s · ${row.category}`)
  if (cloud.cloudAvailable) void uploadRecording(row.id)
}

/** Saves when IndexedDB is not usable at all: straight to OneDrive, the blob only lives in memory. */
export async function saveCloudOnly(rec: Recording, blob: Blob): Promise<void> {
  if (!blob.size) throw new Error('The recording is empty - nothing was saved.')
  const row: Row = adopt({ ...rec, hasLocal: false, status: 'local' })
  blobCache.set(row.id, blob)
  setItems([...items(), row])
  audit('recorded', row.title, `${fmtSize(row.size)} · ${Math.round(row.durationMs / 1000)} s · ${row.category}`)
  await uploadRecording(row.id)
}

export async function uploadRecording(id: string): Promise<void> {
  const r = find(id)
  if (!r || r.status === 'uploading') return
  if (!cloud.cloudAvailable) { toast('Cloud storage is not connected (Local mode).', 'info'); return }
  const s = settingsStore.get()
  const blob = (await db.getBlob(id).catch(() => undefined)) ?? blobCache.get(id)
  if (!blob || !blob.size) { await patch(id, { status: 'failed', note: 'The local copy is missing or empty, nothing to upload.' }); return }
  if (blob.size > s.maxUploadMb * 1024 * 1024) {
    const note = `Too large to upload (${fmtSize(blob.size)} > ${s.maxUploadMb} MB limit). Kept on this device - use Download, or raise the limit in Settings.`
    await patch(id, { status: 'local', note })
    toast(`"${r.title}" stays on this device: ${fmtSize(blob.size)} is over the ${s.maxUploadMb} MB upload limit.`, 'info')
    return
  }
  await patch(id, { status: 'uploading', note: undefined })
  try {
    const folder = folderNow()
    const video = await cloud.createFile(folder, `${id}.${r.ext}`, blob)
    let cur = (await patch(id, { cloud: { fileId: video.id, path: `${folder}/${id}.${r.ext}`, webUrl: video.webUrl, uniqueId: uniqueIdFromETag(video.etag) || undefined } }))!
    learnOneDriveBase(video.webUrl, 'the item web URL returned by CreateFile')
    if (cur.sharing === 'org' && bound('shareLink')) {
      try {
        const url = await cloud.shareLink(video.id, s.shareScope)
        learnOneDriveBase(url, 'the sharing link returned by CreateShareLink')
        cur = (await patch(id, { cloud: { ...cur.cloud!, shareUrl: url, shareScope: s.shareScope, shareType: 'View', sharedAt: new Date().toISOString(), links: { [`View:${s.shareScope}`]: url } } }))!
      } catch (e) { log(`share link for ${id} failed: ${errText(e)}`); toast(`"${cur.title}" was saved, but the sharing link could not be created: ${errText(e)}`, 'err') }
    }
    cur = await writeSidecar(cur)
    await patch(id, { status: 'cloud', note: undefined })
    libraryStore.set((st) => ({ ...st, mode: 'cloud', cloudError: '' }))
    scheduleIndexWrite()
    audit('uploaded', cur.title, `${cur.cloud?.path ?? ''} · ${fmtSize(blob.size)}`)
    toast(`"${cur.title}" saved to OneDrive`, 'ok')
    if (!s.keepLocal && cur.hasLocal) { await db.delBlob(id).catch(() => undefined); await patch(id, { hasLocal: false }) }
  } catch (e) {
    const msg = errText(e)
    await patch(id, { status: 'failed', note: msg })
    toast(`Upload failed for "${r.title}" - it is safe on this device. ${msg}`, 'err', { label: 'Retry', run: () => void uploadRecording(id) })
  }
}

export type Editable = Pick<Partial<Recording>, 'title' | 'description' | 'tags' | 'category' | 'sharing' | 'favorite' | 'collection' | 'thumb' | 'bookmarks' | 'notes' | 'attendees'>
export async function updateRecording(id: string, p: Editable, quiet = false): Promise<void> {
  const next = await patch(id, p)
  if (!next) return
  if (!quiet) audit('edited', next.title, Object.keys(p).join(', '))
  if (next.cloud && next.status === 'cloud' && cloud.cloudAvailable) {
    try { await writeSidecar(next) }
    catch (e) { toast(`Saved locally, but OneDrive could not be updated: ${errText(e)}`, 'err') }
  }
}

export async function removeRecording(id: string): Promise<void> {
  const r = find(id)
  if (!r) return
  if (r.cloud && cloud.cloudAvailable) {
    const folder = r.cloud.path.replace(/\/[^/]+$/, '')
    const fileId = r.cloud.fileId || (await cloud.metadataByPath(r.cloud.path).catch(() => null))?.id
    const sideId = r.cloud.sidecarId || cloud.knownFileId(`${folder}/${id}.json`) || (await cloud.metadataByPath(`${folder}/${id}.json`).catch(() => null))?.id
    if (fileId) await cloud.deleteFile(fileId)
    if (sideId) await cloud.deleteFile(sideId)
    cloud.forgetFileId(r.cloud.path); cloud.forgetFileId(`${folder}/${id}.json`)
  }
  await db.delBlob(id).catch(() => undefined)
  await db.delMeta(id).catch(() => undefined)
  blobCache.delete(id)
  setItems(items().filter((x) => x.id !== id))
  scheduleIndexWrite()
  audit('deleted', r.title, r.cloud ? 'cloud + local copies' : 'local copy')
}

const blobCache = new Map<string, Blob>()
/** The video bytes: local copy, else memory cache, else fetched from OneDrive on demand. */
export async function getRecordingBlob(id: string): Promise<Blob> {
  const r = find(id)
  if (!r) throw new Error('Recording not found')
  const local = await db.getBlob(id).catch(() => undefined)
  if (local?.size) return local
  const hit = blobCache.get(id)
  if (hit) return hit
  if (!r.cloud || !cloud.cloudAvailable) throw new Error('This recording has no local copy and the cloud copy is not reachable.')
  const blob = await cloud.toBlob(await cloud.getContent(r.cloud.fileId, r.cloud.path), r.mime)
  if (!blob.size) throw new Error('OneDrive returned an empty file for this recording.')
  blobCache.set(id, blob)
  if (blobCache.size > 4) blobCache.delete(blobCache.keys().next().value as string)
  if (settingsStore.get().keepLocal) void db.putBlob(id, blob).then(() => patch(id, { hasLocal: true })).catch(() => undefined)
  return blob
}

export interface RepairReport { checked: number; ok: number; repaired: number; failed: number; details: string[] }
/**
 * One-time repair for uploads made before 1.2.1, which OneDrive stored as base64 TEXT (about 4/3 of the real size).
 * For every cloud recording the stored size is compared with the size in its sidecar. A text-encoded file is
 * replaced from the local copy when there is one, otherwise it is downloaded, decoded and uploaded again.
 */
export async function repairCloudCopies(onProgress?: (text: string) => void): Promise<RepairReport> {
  const rep: RepairReport = { checked: 0, ok: 0, repaired: 0, failed: 0, details: [] }
  if (!cloud.cloudAvailable) throw new Error('Cloud storage is not connected (Local mode).')
  const sizes = new Map<string, cloud.CloudEntry>()
  try { for (const e of (await cloud.listFolder(folderNow())).entries) sizes.set(e.name.toLowerCase(), e) } catch (e) { log(`repair: no folder listing (${errText(e)}) - checking file by file`) }
  for (const r0 of items().filter((x) => x.cloud && x.status !== 'uploading')) {
    const name = `${r0.id}.${r0.ext}`
    try {
      onProgress?.(`Checking "${r0.title}"…`)
      const ent = sizes.get(name.toLowerCase()) ?? (await cloud.metadataByPath(r0.cloud!.path))
      if (!ent) { rep.details.push(`${name}: not found in OneDrive`); continue }
      rep.checked++
      if (!r0.size || ent.size === r0.size) { rep.ok++; continue }
      if (!cloud.looksTextEncoded(ent.size, r0.size)) { rep.details.push(`${name}: ${ent.size} bytes in OneDrive, ${r0.size} expected - not a text-encoded upload, left alone`); continue }
      onProgress?.(`Repairing "${r0.title}"…`)
      let blob = await db.getBlob(r0.id).catch(() => undefined)
      let from = 'the local copy'
      if (!blob || blob.size !== r0.size) {
        const fixed = cloud.undoTextEncoding(await cloud.toBytes(await cloud.getContent(ent.id, r0.cloud!.path)))
        if (!fixed || fixed.length !== r0.size) throw new Error(`could not decode the stored text (${fixed ? `${fixed.length} bytes after decoding, ${r0.size} expected` : 'not base64'})`)
        blob = new Blob([fixed], { type: r0.mime }); from = 'the decoded cloud file'
      }
      const folder = r0.cloud!.path.replace(/\/[^/]+$/, '')
      await cloud.deleteFile(ent.id)
      const video = await cloud.createFile(folder, name, blob)
      blobCache.delete(r0.id)
      let cur = (await patch(r0.id, { cloud: { ...r0.cloud!, fileId: video.id, path: `${folder}/${name}`, shareUrl: undefined }, status: 'cloud', note: undefined }))!
      if (r0.cloud!.shareUrl && bound('shareLink')) {
        try { cur = (await patch(r0.id, { cloud: { ...cur.cloud!, shareUrl: await cloud.shareLink(video.id, settingsStore.get().shareScope) } }))! } catch (e) { log(`repair: new share link for ${name} failed: ${errText(e)}`) }
      }
      await writeSidecar(cur)
      rep.repaired++; rep.details.push(`${name}: repaired from ${from} (${ent.size} -> ${video.size} bytes)${r0.cloud!.shareUrl ? ' - the share link changed' : ''}`)
    } catch (e) { rep.failed++; rep.details.push(`${name}: FAILED - ${errText(e)}`) }
  }
  for (const d of rep.details) log(`repair: ${d}`)
  const summary = `${rep.checked} checked, ${rep.ok} fine, ${rep.repaired} repaired, ${rep.failed} failed`
  log(`repair: ${summary}`)
  if (rep.repaired) { audit('repaired', `${rep.repaired} recording${rep.repaired === 1 ? '' : 's'}`, 'cloud copies stored as text by an older version were re-uploaded as video files'); scheduleIndexWrite() }
  return rep
}

/**
 * A sharing link via the OneDrive connector (created once per type + scope, then cached on the recording).
 * Throws with the connector's full answer when it cannot be created - callers show that text.
 */
export async function getShareLink(id: string, type: LinkType = 'View', scope: LinkScope = settingsStore.get().shareScope): Promise<string> {
  const r = find(id)
  if (!r) throw new Error('Recording not found')
  const key = `${type}:${scope}`
  const known = r.cloud?.links?.[key] ?? (type === 'View' && (r.cloud?.shareScope ?? settingsStore.get().shareScope) === scope ? r.cloud?.shareUrl : undefined)
  if (known) { learnOneDriveBase(known, 'a sharing link created earlier'); return known }
  if (!r.cloud?.fileId || !cloud.cloudAvailable) throw new Error('Only recordings saved to OneDrive can be shared with a link. Download the file to share it another way.')
  if (!bound('shareLink')) throw new Error('The OneDrive connector in this build has no CreateShareLink operation (see Diagnostics). Use "Share in OneDrive" instead.')
  const url = await cloud.shareLink(r.cloud.fileId, scope, type)
  learnOneDriveBase(url, 'the sharing link returned by CreateShareLink')
  const next = await patch(id, { cloud: { ...r.cloud, shareUrl: url, shareScope: scope, shareType: type, sharedAt: new Date().toISOString(), links: { ...(r.cloud.links ?? {}), [key]: url } }, sharing: 'org' })
  audit('shared', r.title, `${type.toLowerCase()} link for ${scope === 'Organization' ? 'the organization' : 'anyone'} created`)
  if (next) await writeSidecar(next).catch((e) => log(`sidecar update after share failed: ${errText(e)}`))
  return url
}
/** Remembers that the recording was shared (Teams, email, opened in OneDrive to share): drives the "Shared" badge and filter. */
export async function markShared(id: string, how: string): Promise<void> {
  const r = find(id)
  if (!r) return
  audit('shared', r.title, how)
  if (!r.cloud) return
  const next = await patch(id, { cloud: { ...r.cloud, sharedAt: new Date().toISOString() } })
  if (next && cloud.cloudAvailable && next.status === 'cloud') void writeSidecar(next).catch((e) => log(`sidecar update after share failed: ${errText(e)}`))
}

/** "Keep only in cloud": removes the copy on this device of a recording that is safely in OneDrive. */
export async function dropLocalCopy(id: string): Promise<boolean> {
  const r = find(id)
  if (!r || !r.hasLocal || r.status !== 'cloud' || !r.cloud) return false
  await db.delBlob(id).catch(() => undefined)
  blobCache.delete(id)
  await patch(id, { hasLocal: false })
  audit('cleanup', r.title, 'local copy removed (kept in OneDrive)')
  return true
}

/** Frees local copies that are safely in the cloud and older than the retention window. */
export async function retentionCleanup(): Promise<number> {
  const days = settingsStore.get().retentionDays
  if (!days || days <= 0) return 0
  const cutoff = Date.now() - days * 86400_000
  let n = 0
  for (const r of items()) {
    if (!r.hasLocal || r.status !== 'cloud' || new Date(r.createdAt).getTime() > cutoff) continue
    await db.delBlob(r.id).catch(() => undefined)
    await patch(r.id, { hasLocal: false })
    n++
  }
  if (n) { audit('cleanup', `${n} recording${n === 1 ? '' : 's'}`, `local copies older than ${days} days removed (cloud copies kept)`); log(`retention: removed ${n} local copies`) }
  return n
}
