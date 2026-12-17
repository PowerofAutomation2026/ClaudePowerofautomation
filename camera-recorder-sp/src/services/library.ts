/**
 * The recording library of ONE user - WRITE-ONCE.
 *
 * A saved recording is a permanent record: this module has no function that deletes, renames, edits, trims or
 * re-thumbnails one, and the connector layer has no operation that could (services/connector.ts, lib/spguard.ts).
 *
 *   <Library>/<user>/<yyyy>/<MM>/<id>.webm                 the video                      written once
 *   <Library>/<user>/<yyyy>/<MM>/<id>.json                 details + thumbnail + SHA-256  written once
 *   <Library>/<user>/<yyyy>/<MM>/<id>.note-<time>.json     one file per note              append-only
 *   <Library>/<user>/_audit/<time>.json                    audit batches                  append-only
 *   <Library>/<user>/_index.json, _settings.json, _playlists.json     helper files, NOT records (may be replaced):
 *                                                          a fast list for start-up, sharing links, favourites
 *
 * Source of truth: SharePoint when it is connected (IndexedDB is a cache, so a wiped browser loses nothing),
 * IndexedDB in Local mode. Only recordings whose owner is the signed-in user are shown.
 */
import type { LinkScope, LinkType, Note, Recording } from '../types'
import { audit } from '../lib/audit'
import { db } from '../lib/db'
import { fmtSize } from '../lib/format'
import { sha256Hex, shortHash } from '../lib/hash'
import { hexHead, sniffVideo, typedVideo } from '../lib/media'
import { log } from '../lib/oplog'
import { settingsStore } from '../lib/settings'
import { directUrl, openInSharePoint, recordFolder, userFolder } from '../lib/spUrl'
import { createStore } from '../lib/store'
import { toast } from '../lib/toast'
import { hydrateCloudState, userDir } from './cloudstate'
import { currentUserId, userStore } from './identity'
import { currentLocation, locationStore, resolveLocation, retentionLabel } from './location'
import { hydratePlaylists } from './playlists'
import * as sp from './sp'

export { displayUser, userStore } from './identity'

export type StorageMode = 'local' | 'cloud' | 'offline' | 'error' | 'setup'
export interface LibraryState {
  items: Recording[]
  loading: boolean      // nothing to show yet (first load)
  syncing: boolean      // talking to SharePoint
  mode: StorageMode
  cloudError: string
  syncDetail: string    // how the last sync got its data (shown in Diagnostics)
  lastSync: string
  storageError: string  // IndexedDB unavailable
}
const fresh = (): LibraryState => ({ items: [], loading: true, syncing: false, mode: sp.cloudAvailable ? 'cloud' : 'local', cloudError: '', syncDetail: '', lastSync: '', storageError: '' })
export const libraryStore = createStore<LibraryState>(fresh())

type Row = Recording & { noteFiles?: string[]; attempt?: number }
const errText = (e: unknown) => String((e as Error)?.message ?? e)
const items = () => libraryStore.get().items as Row[]
const find = (id: string) => items().find((r) => r.id === id)
const setItems = (next: Row[]) => libraryStore.set((s) => ({ ...s, items: [...next].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }))
const cache = (r: Row) => db.putMeta(r).catch(() => undefined)
const HASH_VERIFY_MAX = 32 * 1024 * 1024      // uploads up to this size are read back and compared by SHA-256

/** Mine = recorded by the signed-in user. */
const mine = (r: { ownerId?: string }) => !r.ownerId || r.ownerId === currentUserId()
const adopt = <T extends Partial<Recording>>(r: T): T => (r.ownerId ? r : { ...r, ownerId: currentUserId(), ownerUpn: userStore.get().upn })

/** Local bookkeeping only (status, cache flags, index-held markers). Never touches the record in SharePoint. */
async function mark(id: string, p: Partial<Row>): Promise<Row | undefined> {
  const cur = find(id)
  if (!cur) return undefined
  const next = { ...cur, ...p }
  setItems(items().map((r) => (r.id === id ? next : r)))
  await cache(next)
  return next
}

/** What goes into the sidecar: the record itself, without device state and without the index-held markers. */
function recordOf(r: Row) {
  const { hasLocal: _h, status: _s, note: _n, progress: _p, noteFiles: _f, attempt: _a, notes: _notes, favorite: _fav, cloud, ...rest } = r
  void _h; void _s; void _n; void _p; void _f; void _a; void _notes; void _fav
  const { links: _l, sharedAt: _sa, ...where } = cloud ?? ({} as NonNullable<Recording['cloud']>)
  void _l; void _sa
  return { ...rest, cloud: cloud ? where : undefined }
}
const sidecarText = (r: Row) => JSON.stringify({ schema: 'camera-recorder-record/1', writeOnce: true, ...recordOf(r) }, null, 1)
const indexRow = (r: Row) => { const { hasLocal: _h, status: _s, note: _n, progress: _p, attempt: _a, thumb: _t, ...rest } = r; void _h; void _s; void _n; void _p; void _a; void _t; return rest }

function fromCloud(meta: Partial<Row>, cur: Row | undefined): Row {
  const id = String(meta.id)
  const c = meta.cloud ?? cur?.cloud
  return adopt({
    id, title: String(meta.title ?? id), description: String(meta.description ?? ''), tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
    category: meta.category ?? 'Other', createdAt: String(meta.createdAt ?? new Date().toISOString()),
    durationMs: Number(meta.durationMs ?? 0), size: Number(meta.size ?? 0), mime: String(meta.mime ?? 'video/webm'), ext: String(meta.ext ?? 'webm'),
    width: Number(meta.width ?? 0), height: Number(meta.height ?? 0),
    thumb: typeof meta.thumb === 'string' && meta.thumb.startsWith('data:image/') ? meta.thumb : cur?.thumb,
    sha256: String(meta.sha256 ?? cur?.sha256 ?? ''), sealedAt: meta.sealedAt ? String(meta.sealedAt) : cur?.sealedAt,
    owner: { name: String(meta.owner?.name ?? ''), email: String(meta.owner?.email ?? '') }, ownerId: String(meta.ownerId ?? ''), ownerUpn: String(meta.ownerUpn ?? ''),
    bookmarks: Array.isArray(meta.bookmarks) ? meta.bookmarks.filter((b) => b && Number.isFinite(b.t)).map((b) => ({ t: Number(b.t), label: String(b.label ?? '') })) : undefined,
    transcript: Array.isArray(meta.transcript) ? meta.transcript.filter((b) => b && Number.isFinite(b.t)).map((b) => ({ t: Number(b.t), text: String(b.text ?? '') })) : undefined,
    collection: meta.collection ? String(meta.collection) : undefined, replyTo: meta.replyTo ? String(meta.replyTo) : undefined, meeting: meta.meeting ? String(meta.meeting) : undefined,
    attendees: Array.isArray(meta.attendees) ? meta.attendees.map(String).filter((a) => /^[^\s@]+@[^\s@]+$/.test(a)).slice(0, 60) : undefined,
    preset: meta.preset ? String(meta.preset) : undefined, mode: meta.mode === 'testimonial' || meta.mode === 'social' ? meta.mode : undefined, requestedBy: meta.requestedBy ? String(meta.requestedBy) : undefined, consent: meta.consent === true ? true : undefined,
    cloud: c ? { ...c, links: cur?.cloud?.links ?? meta.cloud?.links, sharedAt: cur?.cloud?.sharedAt ?? meta.cloud?.sharedAt } : undefined,
    notes: cur?.notes ?? (Array.isArray(meta.notes) ? meta.notes : undefined), noteFiles: cur?.noteFiles ?? (Array.isArray(meta.noteFiles) ? meta.noteFiles : undefined),
    favorite: cur?.favorite ?? !!meta.favorite,
    hasLocal: cur?.hasLocal ?? false, status: 'cloud',
  })
}

// ------------------------------------------------------------------ startup / user switch
let generation = 0
/** (Re)loads the library for the current user. Call after the user is known, and again if the user or the storage location changes. */
export async function initLibrary() {
  const gen = ++generation
  blobCache.clear(); verified.clear(); clearTimeout(indexTimer); indexDirty = false
  libraryStore.set(fresh())
  try {
    const rows = ((await db.allMeta()) as Row[]).filter(mine).map(adopt)
    const local = new Set((await db.blobKeys().catch(() => [])).map(String))
    for (const r of rows) {
      r.hasLocal = local.has(r.id)
      if (r.status === 'uploading') { r.status = 'failed'; r.progress = undefined; r.note = 'Saving was interrupted - press Retry.'; await cache(r) }
    }
    if (gen !== generation) return
    setItems(rows)
  } catch (e) {
    libraryStore.set((s) => ({ ...s, storageError: `Local storage (IndexedDB) is not available: ${errText(e)}` }))
    log(`IndexedDB failed: ${errText(e)}`)
  }
  if (!sp.cloudAvailable) { libraryStore.set((s) => ({ ...s, loading: false })); await retentionCleanup(); return }
  const u = userStore.get()
  const where = await resolveLocation(u.upn || u.name || u.id)
  if (gen !== generation) return
  if (where.status !== 'ready') { libraryStore.set((s) => ({ ...s, loading: false, mode: where.status === 'error' ? 'error' : 'setup', cloudError: where.error })); return }
  libraryStore.set((s) => ({ ...s, loading: s.items.length === 0, syncing: true, mode: 'cloud' }))
  await hydrateCloudState()
  if (gen !== generation) return
  void hydratePlaylists()
  await refreshLibrary()
  await retentionCleanup()
  // Recordings saved while SharePoint was not ready yet (or before the location was chosen) go up now.
  for (const r of items()) if (r.status === 'local' && r.hasLocal && !r.note) void uploadRecording(r.id)
}

// ------------------------------------------------------------------ sync
interface IndexFile { schema: string; updatedAt: string; ownerId: string; ownerUpn: string; items: Partial<Row>[] }

let refreshing: Promise<void> | null = null
export function refreshLibrary(announce = false): Promise<void> {
  if (!sp.cloudAvailable || !currentLocation()) return Promise.resolve()
  return (refreshing ??= doRefresh(announce).finally(() => { refreshing = null }))
}

async function doRefresh(announce: boolean) {
  const gen = generation
  const loc = currentLocation(), dir = userDir()
  if (!loc || !dir) return
  libraryStore.set((s) => ({ ...s, syncing: true }))
  const steps: string[] = []
  let changed = false, added = 0
  try {
    // 1. the user's index (one read, no listing)
    let index: IndexFile | null = null
    let indexErr = ''
    try {
      const raw = await sp.readByPath(loc.site, `${dir}/_index.json`)
      if (raw != null) index = await sp.toJson<IndexFile>(raw)
      if (index && !Array.isArray(index.items)) index = null
      steps.push(index ? `index: ${index.items.length} entries` : 'index: none yet')
    } catch (e) { indexErr = errText(e); steps.push(`index: could not be read (${indexErr.slice(0, 120)})`) }
    if (gen !== generation) return
    if (index) {
      let rows = items()
      for (const m of index.items) {
        if (!m?.id || !mine(m)) continue
        const cur = rows.find((r) => r.id === m.id)
        if (cur && cur.status !== 'cloud') continue
        const row = fromCloud({ ...m }, cur ? { ...cur, cloud: m.cloud ? { ...cur.cloud!, ...m.cloud } : cur.cloud, favorite: !!m.favorite, notes: m.notes ?? cur.notes, noteFiles: m.noteFiles ?? cur.noteFiles } : undefined)
        rows = cur ? rows.map((r) => (r.id === m.id ? row : r)) : [...rows, row]
        void cache(row)
      }
      setItems(rows)
      libraryStore.set((s) => ({ ...s, loading: false }))
    }

    // 2. the folders themselves: <user>/<yyyy>/<MM>
    let files: sp.FileEntry[] | null = null
    let listErr = ''
    try {
      const top = await sp.listFolder(loc.site, dir)
      files = []
      const months: string[] = []
      const years = top.folders.filter((n) => /^\d{4}$/.test(n))
      await Promise.all(years.map(async (y) => { const l = await sp.listFolder(loc.site, `${dir}/${y}`); for (const m of l.folders) if (/^\d{2}$/.test(m)) months.push(`${dir}/${y}/${m}`) }))
      const queue = [...months]
      const walker = async () => { for (let m = queue.shift(); m; m = queue.shift()) files!.push(...(await sp.listFolder(loc.site, m)).files) }
      await Promise.all([walker(), walker(), walker()])
      steps.push(top.exists ? `listing: ${files.length} files in ${months.length} month folder${months.length === 1 ? '' : 's'} via ${top.via}` : 'listing: your folder does not exist yet')
    } catch (e) { files = null; listErr = errText(e); steps.push('listing: not available - relying on the index'); log(`sync: ${listErr}`) }
    if (gen !== generation) return

    if (files) {
      const sidecars = files.filter((f) => /\.json$/i.test(f.name) && !/^_/.test(f.name) && !/\.note-[^.]+\.json$/i.test(f.name))
      const noteFiles = files.filter((f) => /\.note-[^.]+\.json$/i.test(f.name))
      const seen = new Set<string>()
      const queue = [...sidecars]
      const worker = async () => {
        for (let sc = queue.shift(); sc; sc = queue.shift()) {
          const id = sc.name.replace(/\.json$/i, '').replace(/-r\d+$/, '')
          seen.add(id)
          const cur = find(id)
          if (cur && (cur.status === 'uploading' || (cur.status === 'cloud' && cur.thumb !== undefined))) continue
          try {
            const meta = await sp.toJson<Partial<Row>>(await sp.readByPath(loc.site, sc.path))
            if (!meta || typeof meta !== 'object' || !meta.id) throw new Error('not a Camera Recorder record')
            if (!mine(meta)) { log(`sync: ${sc.name} belongs to another user (${meta.ownerUpn || meta.ownerId}) - ignored`); continue }
            if (gen !== generation) return
            const row = fromCloud(meta, find(id))
            if (row.thumb === undefined) row.thumb = ''
            if (!cur) { added++; changed = true }
            setItems(find(id) ? items().map((r) => (r.id === id ? row : r)) : [...items(), row])
            await cache(row)
          } catch (e) { log(`sync: skipped ${sc.name}: ${errText(e)}`) }
        }
      }
      await Promise.all([worker(), worker(), worker()])
      if (gen !== generation) return
      // notes: one append-only file each
      for (const nf of noteFiles) {
        const id = nf.name.replace(/\.note-[^.]+\.json$/i, '').replace(/-r\d+$/, '')
        const cur = find(id)
        if (!cur || cur.noteFiles?.includes(nf.name)) continue
        try {
          const j = await sp.toJson<{ note?: Note }>(await sp.readByPath(loc.site, nf.path))
          const n = j?.note
          const now = find(id)
          if (now && n && Number.isFinite(n.t)) { await mark(id, { notes: [...(now.notes ?? []).filter((x) => x.id !== n.id), { id: String(n.id), t: Number(n.t), text: String(n.text ?? '').slice(0, 500), emoji: n.emoji ? String(n.emoji).slice(0, 8) : undefined, at: String(n.at ?? ''), by: n.by ? String(n.by) : undefined }], noteFiles: [...(now.noteFiles ?? []), nf.name] }); changed = true }
        } catch (e) { log(`sync: note ${nf.name} skipped: ${errText(e)}`) }
      }
      // Known as saved but no longer in the library (removed directly in SharePoint by someone with the rights to).
      for (const r of items()) {
        if (r.status !== 'cloud' || seen.has(r.id)) continue
        changed = true
        if (r.hasLocal) await mark(r.id, { status: 'local', note: 'This record is no longer in the SharePoint library (it was removed there). Only the copy on this device remains.' })
        else { setItems(items().filter((x) => x.id !== r.id)); await db.delMeta(r.id).catch(() => undefined) }
      }
      if (!index && seen.size) changed = true
    } else if (index) {
      void lazyThumbs(gen)
    } else {
      throw new Error(`SharePoint could not be read. Index: ${indexErr || 'missing'}. ${listErr}`)
    }

    libraryStore.set((s) => ({ ...s, mode: 'cloud', cloudError: '', syncDetail: steps.join(' · '), lastSync: new Date().toISOString() }))
    log(`sync: ${steps.join(' · ')} -> ${items().filter((r) => r.status === 'cloud').length} saved recordings`)
    if (changed) scheduleIndexWrite()
    if (announce) toast(added ? `Library refreshed - ${added} new recording${added === 1 ? '' : 's'}` : 'Library is up to date', 'ok')
  } catch (e) {
    const m = errText(e)
    const offline = /timed out|failed to fetch|network|offline/i.test(m)
    const first = libraryStore.get().mode === 'cloud'
    libraryStore.set((s) => ({ ...s, mode: offline ? 'offline' : 'error', cloudError: m, syncDetail: steps.join(' · ') }))
    log(`sync FAILED: ${m}`)
    if (first || announce) toast(`${offline ? 'SharePoint is not reachable' : 'SharePoint could not be read'} - showing what is cached on this device. ${m.slice(0, 220)}`, 'err')
  } finally {
    if (gen === generation) libraryStore.set((s) => ({ ...s, syncing: false, loading: false }))
  }
}

/** Thumbnails are not in the index: fetch the sidecars in the background. */
async function lazyThumbs(gen: number) {
  const queue = items().filter((r) => r.status === 'cloud' && r.thumb === undefined && r.cloud).map((r) => r.id)
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const r = find(id)
      if (!r?.cloud || gen !== generation) return
      try {
        const meta = await sp.toJson<Partial<Recording>>(await sp.readByPath(r.cloud.site, r.cloud.path.replace(/\.[^./]+$/, '.json')))
        await mark(id, { thumb: typeof meta.thumb === 'string' && meta.thumb.startsWith('data:image/') ? meta.thumb : '' })
      } catch (e) { log(`thumbnail for ${id}: ${errText(e).slice(0, 120)}`); await mark(id, { thumb: '' }) }
    }
  }
  await Promise.all([worker(), worker(), worker()])
}

// ---- _index.json: a helper file (not a record), rewritten (debounced, serialised) when the list changes ----
let indexTimer: ReturnType<typeof setTimeout> | undefined
let indexDirty = false
let indexWriting: Promise<void> = Promise.resolve()
export function scheduleIndexWrite() {
  if (!sp.cloudAvailable || !currentLocation()) return
  indexDirty = true
  clearTimeout(indexTimer)
  indexTimer = setTimeout(() => { void flushIndex() }, 700)
}
/** Resolves when the index in SharePoint reflects the current library. */
export function flushIndex(): Promise<void> {
  clearTimeout(indexTimer)
  indexWriting = indexWriting.then(async () => {
    const loc = currentLocation(), dir = userDir()
    if (!indexDirty || !loc || !dir) return
    indexDirty = false
    const u = userStore.get()
    const body: IndexFile = { schema: 'camera-recorder-index/1', updatedAt: new Date().toISOString(), ownerId: u.id, ownerUpn: u.upn, items: items().filter((r) => r.status === 'cloud' && r.cloud).map(indexRow) }
    try { const ok = await sp.writeHelper(loc.site, dir, '_index.json', JSON.stringify(body)); log(ok ? `index: _index.json written (${body.items.length} entries)` : 'index: cannot be replaced here - the folder listing is used instead') }
    catch (e) { indexDirty = true; log(`index: write failed - ${errText(e)}`) }
  })
  return indexWriting
}

// ------------------------------------------------------------------ saving (the only way a record comes into being)
/** Seals a recording: hashes it, keeps it on this device and - when SharePoint is connected - saves it there. */
export async function saveNewRecording(rec: Recording, blob: Blob, opts: { memoryOnly?: boolean } = {}): Promise<void> {
  if (!blob.size) throw new Error('The recording is empty - nothing was saved.')
  const sha256 = rec.sha256 || (await sha256Hex(blob))
  const row: Row = adopt({ ...rec, sha256, sealedAt: new Date().toISOString(), hasLocal: !opts.memoryOnly, status: 'local' })
  if (opts.memoryOnly) blobCache.set(row.id, blob)
  else { await db.putBlob(row.id, blob); await db.putMeta(row) }
  setItems([...items(), row])
  audit('recorded', row.title, `${fmtSize(row.size)} · ${Math.round(row.durationMs / 1000)} s · ${row.category} · SHA-256 ${shortHash(sha256)}`)
  if (sp.cloudAvailable && currentLocation()) { const p = uploadRecording(row.id); if (opts.memoryOnly) await p; else void p }
}

export async function uploadRecording(id: string): Promise<void> {
  const r = find(id)
  if (!r || r.status === 'uploading' || r.status === 'cloud') return
  const loc = currentLocation()
  if (!sp.cloudAvailable) { toast('SharePoint is not connected (Local mode).', 'info'); return }
  if (!loc) { toast('Choose where recordings are saved first.', 'info'); return }
  const s = settingsStore.get()
  const blob = (await db.getBlob(id).catch(() => undefined)) ?? blobCache.get(id)
  if (!blob || !blob.size) { await mark(id, { status: 'failed', note: 'The copy on this device is missing or empty, nothing to save.' }); return }
  if (blob.size > s.maxUploadMb * 1024 * 1024) {
    await mark(id, { status: 'local', note: `Too large to save to SharePoint (${fmtSize(blob.size)} > ${s.maxUploadMb} MB limit). Kept on this device - use Download, or raise the limit in Settings.` })
    toast(`"${r.title}" stays on this device: ${fmtSize(blob.size)} is over the ${s.maxUploadMb} MB limit.`, 'info')
    return
  }
  await mark(id, { status: 'uploading', note: undefined, progress: 0.08 })
  const u = userStore.get()
  const folder = recordFolder(loc.libraryPath, userFolder(u.upn, u.id), r.createdAt)
  const base = r.attempt ? `${id}-r${r.attempt}` : id
  const name = `${base}.${r.ext}`
  try {
    const sha256 = r.sha256 || (await sha256Hex(blob))
    // 1. the video - added once, never replaced
    let video: sp.FileEntry
    try { video = await sp.createFile(loc.site, folder, name, blob) }
    catch (e) {
      if (!sp.isConflict(e)) throw e
      // An earlier attempt got this far (the details file did not): accept the stored file only if it is the same size.
      const there = await sp.fileProps(loc.site, `${folder}/${name}`)
      if (!there || there.size !== blob.size) throw new sp.UploadMismatch(`A different file called ${name} is already in SharePoint (${there?.size ?? '?'} bytes, ${blob.size} expected). It is left untouched; Retry saves under a new name.`)
      log(`${name} is already in SharePoint with the right size - continuing with the details file`)
      video = there
    }
    await mark(id, { progress: 0.62 })
    // 2. read it back and compare the SHA-256 (small files) - otherwise the size check stands
    let how: 'sha256' | 'size' = 'size'
    if (blob.size <= HASH_VERIFY_MAX) {
      const back = await sp.toBytes(await sp.readByPath(loc.site, `${folder}/${name}`))
      const got = await sha256Hex(back)
      if (got !== sha256) { sp.noteCheck(name, blob.size, back.length, 'SHA-256 differs after upload'); throw new sp.UploadMismatch(`The file read back from SharePoint has a different SHA-256 (${shortHash(got)}, expected ${shortHash(sha256)}). It was NOT accepted as the record; Retry saves under a new name.`) }
      how = 'sha256'
      sp.noteCheck(name, blob.size, back.length, 'read back and compared byte for byte (SHA-256)')
      log(`upload check OK for ${name}: SHA-256 ${shortHash(got)} matches`)
    }
    await mark(id, { progress: 0.8 })
    // 3. retention label (optional, best effort)
    let label: Pick<NonNullable<Recording['cloud']>, 'label' | 'labelState' | 'labelNote'> = {}
    if (retentionLabel()) {
      if (!video.itemId || !sp.restAvailable) label = { label: retentionLabel(), labelState: 'failed', labelNote: !sp.restAvailable ? 'needs "Send an HTTP request to SharePoint"' : 'SharePoint did not return the item id' }
      else {
        try { await sp.setRetentionLabel(loc.site, loc.library, video.itemId, retentionLabel()); label = { label: retentionLabel(), labelState: 'applied' }; audit('labelled', r.title, `retention label "${retentionLabel()}" applied`) }
        catch (e) { label = { label: retentionLabel(), labelState: 'failed', labelNote: errText(e).slice(0, 200) }; log(`retention label for ${name}: ${errText(e)}`); toast(`"${r.title}" was saved, but the retention label "${retentionLabel()}" could not be applied: ${errText(e).slice(0, 160)}`, 'err') }
      }
    }
    // 4. the details file - written once
    const cloud: NonNullable<Recording['cloud']> = { site: loc.site, library: loc.library, path: `${folder}/${name}`, fileId: video.id, itemId: video.itemId, webUrl: directUrl(loc.site, `${folder}/${name}`), verified: how, ...label }
    const cur = (await mark(id, { cloud, sha256, progress: 0.9 }))!
    try {
      const side = await sp.createFile(loc.site, folder, `${base}.json`, new Blob([sidecarText(cur)], { type: 'application/json' }))
      if (retentionLabel() && side.itemId && label.labelState === 'applied') void sp.setRetentionLabel(loc.site, loc.library, side.itemId, retentionLabel()).catch((e) => log(`retention label for the details file: ${errText(e).slice(0, 140)}`))
    } catch (e) { if (!sp.isConflict(e)) throw e; log(`${base}.json exists already - kept as it is`) }
    await mark(id, { status: 'cloud', note: undefined, progress: undefined, attempt: undefined })
    libraryStore.set((st) => ({ ...st, mode: 'cloud', cloudError: '' }))
    scheduleIndexWrite()
    audit('saved', cur.title, `${cloud.path} · ${fmtSize(blob.size)} · SHA-256 ${shortHash(sha256)} · checked by ${how === 'sha256' ? 'reading it back' : 'size'}`)
    toast(`"${cur.title}" saved to SharePoint`, 'ok')
    if (!s.keepLocal && cur.hasLocal) { await db.delBlob(id).catch(() => undefined); await mark(id, { hasLocal: false }) }
  } catch (e) {
    const m = errText(e)
    await mark(id, { status: 'failed', note: m, progress: undefined, cloud: undefined, attempt: e instanceof sp.UploadMismatch ? (r.attempt ?? 0) + 1 : r.attempt })
    toast(`"${r.title}" could not be saved to SharePoint - it is safe on this device. ${m}`, 'err', { label: 'Retry', run: () => void uploadRecording(id) })
  }
}

// ------------------------------------------------------------------ append-only additions and personal markers
/** A note is a NEW file next to the record. Notes cannot be changed or removed afterwards. */
export async function addNote(id: string, n: Note): Promise<void> {
  const r = find(id)
  if (!r) return
  const note: Note = { ...n, by: userStore.get().upn || undefined }
  await mark(id, { notes: [...(r.notes ?? []), note] })
  audit('note added', r.title, `${note.emoji ?? ''} ${note.text}`.trim().slice(0, 120))
  if (!r.cloud || r.status !== 'cloud' || !sp.cloudAvailable) return
  const file = `${r.cloud.path.split('/').pop()!.replace(/\.[^.]+$/, '')}.note-${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}${Math.random().toString(36).slice(2, 6)}.json`
  try {
    await sp.createFile(r.cloud.site, r.cloud.path.replace(/\/[^/]+$/, ''), file, new Blob([JSON.stringify({ schema: 'camera-recorder-note/1', recordingId: id, note }, null, 1)], { type: 'application/json' }))
    const now = find(id)
    if (now) await mark(id, { noteFiles: [...(now.noteFiles ?? []), file] })
    scheduleIndexWrite()
  } catch (e) { toast(`The note is kept on this device, but could not be added in SharePoint: ${errText(e).slice(0, 200)}`, 'err') }
}
/** A personal marker held in the index - it does not touch the record. */
export async function toggleFavorite(id: string): Promise<void> {
  const r = find(id)
  if (!r) return
  await mark(id, { favorite: !r.favorite })
  scheduleIndexWrite()
}

const blobCache = new Map<string, Blob>()
/** Playback could not get the video. `spUrl` opens the file in SharePoint, whose own viewer plays it. */
export class PlaybackError extends Error {
  spUrl: string
  constructor(message: string, spUrl = '') { super(message); this.spUrl = spUrl }
}
/** Address that opens a saved recording in SharePoint's web viewer ('' for a recording that is only on this device). */
export const sharePointUrl = (id: string): string => { const r = find(id); return r?.cloud ? openInSharePoint(r.cloud.site, r.cloud.path) : '' }
/**
 * The video bytes: copy on this device, else memory cache, else read from SharePoint on demand - by path, then by
 * id, then through "Send an HTTP request". A result that is not a video (wrong size, no MP4 / WebM header) is not
 * accepted; the next way is tried. Every step is written to the operation log (Diagnostics). Never fails silently.
 */
export async function getRecordingBlob(id: string, onStep?: (text: string) => void): Promise<Blob> {
  const r = find(id)
  if (!r) throw new PlaybackError('Recording not found')
  const local = await db.getBlob(id).catch(() => undefined)
  if (local?.size) { log(`playback: ${id} from the copy on this device (${local.size} bytes, ${local.type || 'no type'})`); return typedVideo(local, r.mime) }
  const hit = blobCache.get(id)
  if (hit) return hit
  const spUrl = sharePointUrl(id)
  if (!r.cloud || !sp.cloudAvailable) throw new PlaybackError('This recording has no copy on this device and SharePoint is not reachable.', spUrl)
  const readers = sp.contentReaders(r.cloud.site, r.cloud.path)
  if (!readers.length) throw new PlaybackError('No operation to read files from SharePoint is available in this app (GetFileContentByPath).', spUrl)
  const problems: string[] = []
  let blob: Blob | null = null
  for (const [i, rd] of readers.entries()) {
    onStep?.(i ? `Loading video from SharePoint… (way ${i + 1} of ${readers.length})` : 'Loading video from SharePoint…')
    const t0 = Date.now()
    try {
      const raw = await rd.run()
      const shape = sp.describeShape(raw)
      if (raw == null) throw new Error('the connector returned no content (no Content-Type on the response)')
      const bytes = await sp.toBytes(raw)
      const kind = sniffVideo(bytes), head = hexHead(bytes)
      const sizeOk = !r.size || bytes.length === r.size
      log(`playback: ${rd.via} -> ${shape}, ${bytes.length} bytes${r.size ? ` (record: ${r.size})` : ''}, first bytes ${head || '-'}, ${kind || 'not an MP4 / WebM header'}, ${Date.now() - t0} ms`)
      if (!bytes.length) throw new Error('SharePoint returned an empty file')
      if (!kind && !sizeOk) throw new Error(`the answer is not the video (${bytes.length} bytes instead of ${r.size}, first bytes ${head})`)
      if (!sizeOk) log(`playback: size differs from the record (${bytes.length} / ${r.size}) - playing it; the integrity check decides`)
      blob = new Blob([bytes], { type: kind || r.mime.split(';')[0].trim() || 'video/webm' })
      break
    } catch (e) {
      const m = errText(e).slice(0, 260)
      problems.push(`${rd.via}: ${m}`)
      log(`playback: ${rd.via} FAILED after ${Date.now() - t0} ms - ${m}`)
    }
  }
  if (!blob) throw new PlaybackError(`The video could not be loaded from SharePoint. ${problems.join(' | ')}`.slice(0, 600), spUrl)
  blobCache.set(id, blob)
  if (blobCache.size > 4) blobCache.delete(blobCache.keys().next().value as string)
  // kept on this device so that it plays at once next time (Settings > "Keep a copy on this device")
  if (settingsStore.get().keepLocal) void db.putBlob(id, blob).then(() => mark(id, { hasLocal: true })).then(() => log(`playback: ${id} cached on this device`)).catch((e) => log(`playback: could not cache ${id} on this device - ${errText(e).slice(0, 120)}`))
  return blob
}

export type Integrity = 'verified' | 'mismatch' | 'unknown'
const verified = new Map<string, Integrity>()
/** Re-hashes the bytes that are about to be played and compares them with the SHA-256 stored when the record was sealed. */
export async function verifyIntegrity(id: string, blob: Blob): Promise<{ state: Integrity; actual: string }> {
  const r = find(id)
  if (!r?.sha256) return { state: 'unknown', actual: '' }
  const actual = await sha256Hex(blob)
  const state: Integrity = actual === r.sha256 ? 'verified' : 'mismatch'
  if (verified.get(id) !== state) {
    verified.set(id, state)
    if (state === 'mismatch') { audit('verified', r.title, `INTEGRITY MISMATCH: SHA-256 is ${actual}, the record says ${r.sha256}`); log(`integrity MISMATCH for ${id}`) }
    else audit('verified', r.title, `SHA-256 ${shortHash(actual)} matches the record`)
  }
  return { state, actual }
}

/**
 * A sharing link (created once per type + scope and remembered in the index). Throws with everything that was
 * tried when SharePoint refuses - callers show that text. The direct link (cloud.webUrl) needs no call at all.
 */
export async function getShareLink(id: string, type: LinkType, scope: LinkScope): Promise<string> {
  const r = find(id)
  if (!r) throw new Error('Recording not found')
  const key = `${type}:${scope}`
  const known = r.cloud?.links?.[key]
  if (known) return known
  if (!r.cloud || !sp.cloudAvailable) throw new Error('Only recordings saved to SharePoint can be shared with a link.')
  let itemId = r.cloud.itemId
  if (!itemId) itemId = (await sp.fileProps(r.cloud.site, r.cloud.path))?.itemId
  if (!itemId) throw new Error('SharePoint did not tell the item number of this file, which a sharing link needs. Use the direct link or "Share in SharePoint".')
  const loc = currentLocation()
  const url = await sp.sharingLink(r.cloud.site, { title: r.cloud.library, id: loc && loc.site === r.cloud.site && loc.library === r.cloud.library ? loc.libraryId : '' }, itemId, scope, type)
  await mark(id, { cloud: { ...r.cloud, itemId, sharedAt: new Date().toISOString(), links: { ...(r.cloud.links ?? {}), [key]: url } } })
  scheduleIndexWrite()
  audit('shared', r.title, `${type.toLowerCase()} link for ${scope === 'Organization' ? 'the organization' : 'anyone'} created`)
  return url
}
/** Remembers that the recording was shared (drives the "Shared" badge and filter). Held in the index, not in the record. */
export async function markShared(id: string, how: string): Promise<void> {
  const r = find(id)
  if (!r) return
  audit('shared', r.title, how)
  if (!r.cloud) return
  await mark(id, { cloud: { ...r.cloud, sharedAt: new Date().toISOString() } })
  scheduleIndexWrite()
}

// ------------------------------------------------------------------ copies on this device (caches, not records)
/** Clears the copy on this device of a recording that is safely in SharePoint. The record itself is not touched. */
export async function dropLocalCopy(id: string): Promise<boolean> {
  const r = find(id)
  if (!r || !r.hasLocal || r.status !== 'cloud' || !r.cloud) return false
  await db.delBlob(id).catch(() => undefined)
  blobCache.delete(id)
  await mark(id, { hasLocal: false })
  audit('device copy cleared', r.title, 'the cached copy on this device was cleared (the record stays in SharePoint)')
  return true
}
/** Clears device copies that are safely in SharePoint and older than the retention window. */
export async function retentionCleanup(): Promise<number> {
  const days = settingsStore.get().retentionDays
  if (!days || days <= 0) return 0
  const cutoff = Date.now() - days * 86400_000
  let n = 0
  for (const r of items()) {
    if (!r.hasLocal || r.status !== 'cloud' || new Date(r.createdAt).getTime() > cutoff) continue
    await db.delBlob(r.id).catch(() => undefined)
    await mark(r.id, { hasLocal: false })
    n++
  }
  if (n) { audit('device copy cleared', `${n} recording${n === 1 ? '' : 's'}`, `cached copies older than ${days} days cleared (records stay in SharePoint)`); log(`device cache: cleared ${n} copies`) }
  return n
}
locationStore.subscribe(() => { const st = locationStore.get().status; if (st === 'needed') libraryStore.set((s) => (s.mode === 'setup' ? s : { ...s, mode: 'setup' })) })
