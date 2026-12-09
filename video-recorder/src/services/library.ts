/**
 * The recording library: IndexedDB is the local source of truth (metadata + blobs); when OneDrive is bound,
 * every recording is mirrored as <folder>/<id>.<ext> plus a <folder>/<id>.json sidecar and the folder is
 * listed to discover recordings made elsewhere.
 */
import { getContext } from '@microsoft/power-apps/app'
import type { Owner, Recording } from '../types'
import { audit, setAuditUser } from '../lib/audit'
import { db } from '../lib/db'
import { fmtSize } from '../lib/format'
import { log } from '../lib/oplog'
import { cleanFolder, settingsStore } from '../lib/settings'
import { createStore } from '../lib/store'
import { toast } from '../lib/toast'
import * as cloud from './cloud'
import { bound, hasConnectors } from './connector'

export type StorageMode = 'local' | 'cloud' | 'offline'
export interface LibraryState {
  items: Recording[]
  loading: boolean      // first load from IndexedDB
  syncing: boolean      // talking to OneDrive
  mode: StorageMode
  cloudError: string
  storageError: string  // IndexedDB unavailable
}

export const libraryStore = createStore<LibraryState>({ items: [], loading: true, syncing: false, mode: cloud.cloudAvailable ? 'cloud' : 'local', cloudError: '', storageError: '' })
export const userStore = createStore<Owner & { source: string }>({ name: '', email: '', source: 'default' })

type Row = Recording & { cloudStamp?: string }
const errText = (e: unknown) => String((e as Error)?.message ?? e)
const items = () => libraryStore.get().items as Row[]
const find = (id: string) => items().find((r) => r.id === id)
const setItems = (next: Row[]) => libraryStore.set((s) => ({ ...s, items: [...next].sort((a, b) => b.createdAt.localeCompare(a.createdAt)) }))

async function patch(id: string, p: Partial<Row>): Promise<Row | undefined> {
  const cur = find(id)
  if (!cur) return undefined
  const next = { ...cur, ...p }
  setItems(items().map((r) => (r.id === id ? next : r)))
  try { await db.putMeta(next) } catch (e) { log(`could not persist ${id}: ${errText(e)}`) }
  return next
}

export const displayUser = (): Owner => {
  const u = userStore.get()
  const custom = settingsStore.get().displayName.trim()
  return { name: u.name || custom || 'Me', email: u.email }
}

const sidecarBlob = (r: Row): Blob => {
  const { hasLocal: _h, status: _s, note: _n, cloudStamp: _c, ...rest } = r
  void _h; void _s; void _n; void _c
  return new Blob([JSON.stringify({ schema: 'video-recorder/1', ...rest }, null, 1)], { type: 'application/json' })
}

// ------------------------------------------------------------------ startup
let started = false
export async function initLibrary() {
  if (started) return
  started = true
  void loadUser()
  try {
    const rows = (await db.allMeta()) as Row[]
    // An upload that was running when the tab closed did not finish.
    for (const r of rows) if (r.status === 'uploading') { r.status = 'failed'; r.note = 'Upload was interrupted - press Retry.'; await db.putMeta(r) }
    setItems(rows)
  } catch (e) {
    libraryStore.set((s) => ({ ...s, storageError: `Local storage (IndexedDB) is not available: ${errText(e)}` }))
    log(`IndexedDB failed: ${errText(e)}`)
  }
  libraryStore.set((s) => ({ ...s, loading: false }))
  await retentionCleanup()
  if (cloud.cloudAvailable) await refreshLibrary()
}

async function loadUser() {
  const set = (name: string, email: string, source: string) => {
    if (!name && !email) return
    userStore.set({ name: name || email, email, source })
    setAuditUser(email || name)
  }
  if (hasConnectors || window !== window.top) {
    try {
      const ctx = await Promise.race([getContext(), new Promise<null>((r) => setTimeout(() => r(null), 5000))])
      if (ctx?.user) set(ctx.user.fullName ?? '', ctx.user.userPrincipalName ?? '', 'Power Apps context')
    } catch (e) { log(`getContext failed: ${errText(e)}`) }
  }
  if (hasConnectors && bound('myProfile')) {
    try { const p = await cloud.myProfile(); if (p) set(p.name, p.email, 'Office 365 Users') }
    catch (e) { log(`MyProfile failed: ${errText(e)}`) }
  }
  if (!userStore.get().name) setAuditUser(settingsStore.get().displayName.trim() || 'Me')
}

// ------------------------------------------------------------------ cloud sync
let refreshing: Promise<void> | null = null
export function refreshLibrary(announce = false): Promise<void> {
  if (!cloud.cloudAvailable) return Promise.resolve()
  return (refreshing ??= doRefresh(announce).finally(() => { refreshing = null }))
}

async function doRefresh(announce: boolean) {
  libraryStore.set((s) => ({ ...s, syncing: true }))
  try {
    const folder = cleanFolder(settingsStore.get().folder)
    const entries = await cloud.listFolder(folder)
    const sidecars = entries.filter((e) => !e.isFolder && /\.json$/i.test(e.name))
    const videos = new Map(entries.filter((e) => !e.isFolder && !/\.json$/i.test(e.name)).map((e) => [e.name.replace(/\.[^.]+$/, ''), e]))
    const seen = new Set<string>()
    const queue = [...sidecars]
    let added = 0
    const worker = async () => {
      for (let sc = queue.shift(); sc; sc = queue.shift()) {
        const id = sc.name.replace(/\.json$/i, '')
        seen.add(id)
        const cur = find(id)
        if (cur?.status === 'uploading') continue
        if (cur?.status === 'cloud' && cur.cloudStamp && cur.cloudStamp === sc.modified && cur.cloud?.sidecarId === sc.id) continue   // cached
        try {
          const meta = await cloud.toJson<Partial<Recording>>(await cloud.getContent(sc.id, `${folder}/${sc.name}`))
          if (!meta || typeof meta !== 'object' || !meta.id) throw new Error('not a Video Recorder sidecar')
          const video = videos.get(id)
          const row: Row = {
            id, title: String(meta.title ?? id), description: String(meta.description ?? ''), tags: Array.isArray(meta.tags) ? meta.tags.map(String) : [],
            category: meta.category ?? 'Other', sharing: meta.sharing === 'org' ? 'org' : 'private', createdAt: String(meta.createdAt ?? sc.modified ?? new Date().toISOString()),
            durationMs: Number(meta.durationMs ?? 0), size: Number(meta.size ?? video?.size ?? 0), mime: String(meta.mime ?? 'video/webm'), ext: String(meta.ext ?? 'webm'),
            width: Number(meta.width ?? 0), height: Number(meta.height ?? 0), thumb: typeof meta.thumb === 'string' && meta.thumb.startsWith('data:image/') ? meta.thumb : undefined,
            owner: { name: String(meta.owner?.name ?? ''), email: String(meta.owner?.email ?? '') },
            cloud: { fileId: video?.id ?? meta.cloud?.fileId ?? '', path: meta.cloud?.path ?? `${folder}/${id}.${meta.ext ?? 'webm'}`, sidecarId: sc.id, shareUrl: meta.cloud?.shareUrl },
            hasLocal: cur?.hasLocal ?? false, status: 'cloud', cloudStamp: sc.modified,
          }
          if (!cur) added++
          setItems(cur ? items().map((r) => (r.id === id ? row : r)) : [...items(), row])
          await db.putMeta(row).catch(() => undefined)
        } catch (e) { log(`skipped ${sc.name}: ${errText(e)}`) }
      }
    }
    await Promise.all([worker(), worker(), worker()])
    // Recordings that were in the cloud but whose sidecar is gone (deleted elsewhere / folder changed).
    for (const r of items()) {
      if (r.status !== 'cloud' || seen.has(r.id)) continue
      if (r.hasLocal) await patch(r.id, { status: 'local', cloud: undefined, cloudStamp: undefined, note: 'No longer in the OneDrive folder - only the local copy remains.' })
      else { setItems(items().filter((x) => x.id !== r.id)); await db.delMeta(r.id).catch(() => undefined) }
    }
    libraryStore.set((s) => ({ ...s, mode: 'cloud', cloudError: '' }))
    if (announce) toast(added ? `Library refreshed - ${added} new recording${added === 1 ? '' : 's'}` : 'Library is up to date', 'ok')
  } catch (e) {
    const msg = errText(e)
    const first = libraryStore.get().mode !== 'offline'
    libraryStore.set((s) => ({ ...s, mode: 'offline', cloudError: msg }))
    if (first || announce) toast(`OneDrive is not reachable - working locally. ${msg}`, 'err')
  } finally {
    libraryStore.set((s) => ({ ...s, syncing: false }))
  }
}

async function writeSidecar(r: Row): Promise<Row> {
  const folder = r.cloud?.path ? r.cloud.path.replace(/\/[^/]+$/, '') : cleanFolder(settingsStore.get().folder)
  const blob = sidecarBlob(r)
  if (r.cloud?.sidecarId && bound('updateFile')) {
    await cloud.updateFile(r.cloud.sidecarId, blob)
    return (await patch(r.id, { cloudStamp: undefined })) ?? r
  }
  if (r.cloud?.sidecarId) await cloud.deleteFile(r.cloud.sidecarId)
  const made = await cloud.createFile(folder, `${r.id}.json`, blob)
  return (await patch(r.id, { cloud: { ...r.cloud!, sidecarId: made.id }, cloudStamp: made.modified || undefined })) ?? r
}

// ------------------------------------------------------------------ actions
export async function saveNewRecording(rec: Recording, blob: Blob): Promise<void> {
  const row: Row = { ...rec, hasLocal: true, status: 'local' }
  await db.putBlob(row.id, blob)
  await db.putMeta(row)
  setItems([...items(), row])
  audit('recorded', row.title, `${fmtSize(row.size)} · ${Math.round(row.durationMs / 1000)} s · ${row.category}`)
  if (cloud.cloudAvailable) void uploadRecording(row.id)
}

export async function uploadRecording(id: string): Promise<void> {
  const r = find(id)
  if (!r || r.status === 'uploading') return
  if (!cloud.cloudAvailable) { toast('Cloud storage is not connected (Local mode).', 'info'); return }
  const s = settingsStore.get()
  const blob = await db.getBlob(id).catch(() => undefined)
  if (!blob) { await patch(id, { status: 'failed', note: 'The local copy is missing, nothing to upload.' }); return }
  if (blob.size > s.maxUploadMb * 1024 * 1024) {
    const note = `Too large to upload (${fmtSize(blob.size)} > ${s.maxUploadMb} MB limit). Kept on this device - use Download, or raise the limit in Settings.`
    await patch(id, { status: 'local', note })
    toast(`"${r.title}" stays on this device: ${fmtSize(blob.size)} is over the ${s.maxUploadMb} MB upload limit.`, 'info')
    return
  }
  await patch(id, { status: 'uploading', note: undefined })
  try {
    const folder = cleanFolder(s.folder)
    const video = await cloud.createFile(folder, `${id}.${r.ext}`, blob)
    let cur = (await patch(id, { cloud: { fileId: video.id, path: `${folder}/${id}.${r.ext}` } }))!
    if (cur.sharing === 'org' && bound('shareLink')) {
      try { const url = await cloud.shareLink(video.id, s.shareScope); cur = (await patch(id, { cloud: { ...cur.cloud!, shareUrl: url } }))! }
      catch (e) { log(`share link for ${id} failed: ${errText(e)}`) }
    }
    cur = await writeSidecar(cur)
    await patch(id, { status: 'cloud', note: undefined })
    libraryStore.set((st) => ({ ...st, mode: 'cloud', cloudError: '' }))
    audit('uploaded', cur.title, `${cur.cloud?.path ?? ''} · ${fmtSize(blob.size)}`)
    toast(`"${cur.title}" saved to OneDrive`, 'ok')
    if (!s.keepLocal) { await db.delBlob(id).catch(() => undefined); await patch(id, { hasLocal: false }) }
  } catch (e) {
    const msg = errText(e)
    await patch(id, { status: 'failed', note: msg })
    toast(`Upload failed for "${r.title}" - it is safe on this device. ${msg}`, 'err', { label: 'Retry', run: () => void uploadRecording(id) })
  }
}

export async function updateRecording(id: string, p: Pick<Partial<Recording>, 'title' | 'description' | 'tags' | 'category' | 'sharing'>): Promise<void> {
  const next = await patch(id, p)
  if (!next) return
  audit('edited', next.title, Object.keys(p).join(', '))
  if (next.cloud && next.status === 'cloud' && cloud.cloudAvailable) {
    try { await writeSidecar(next) }
    catch (e) { toast(`Saved locally, but OneDrive could not be updated: ${errText(e)}`, 'err') }
  }
}

export async function removeRecording(id: string): Promise<void> {
  const r = find(id)
  if (!r) return
  if (r.cloud && cloud.cloudAvailable) {
    if (r.cloud.fileId) await cloud.deleteFile(r.cloud.fileId)
    if (r.cloud.sidecarId) await cloud.deleteFile(r.cloud.sidecarId)
  }
  await db.delBlob(id).catch(() => undefined)
  await db.delMeta(id).catch(() => undefined)
  blobCache.delete(id)
  setItems(items().filter((x) => x.id !== id))
  audit('deleted', r.title, r.cloud ? 'cloud + local copies' : 'local copy')
}

const blobCache = new Map<string, Blob>()
export async function getRecordingBlob(id: string): Promise<Blob> {
  const r = find(id)
  if (!r) throw new Error('Recording not found')
  if (r.hasLocal) {
    const b = await db.getBlob(id).catch(() => undefined)
    if (b) return b
  }
  const hit = blobCache.get(id)
  if (hit) return hit
  if (!r.cloud?.fileId || !cloud.cloudAvailable) throw new Error('This recording has no local copy and the cloud copy is not reachable.')
  const blob = await cloud.toBlob(await cloud.getContent(r.cloud.fileId, r.cloud.path), r.mime)
  blobCache.set(id, blob)
  if (blobCache.size > 3) blobCache.delete(blobCache.keys().next().value as string)
  return blob
}

/** Organization link via the OneDrive connector; cached on the recording. */
export async function getShareLink(id: string): Promise<string> {
  const r = find(id)
  if (!r) throw new Error('Recording not found')
  if (r.cloud?.shareUrl) { audit('shared', r.title, 'link copied (existing link)'); return r.cloud.shareUrl }
  if (!r.cloud?.fileId || !cloud.cloudAvailable) throw new Error('Only recordings saved to OneDrive can be shared with a link. Download the file to share it another way.')
  const scope = settingsStore.get().shareScope
  const url = await cloud.shareLink(r.cloud.fileId, scope)
  const next = await patch(id, { cloud: { ...r.cloud, shareUrl: url }, sharing: 'org' })
  audit('shared', r.title, `${scope} link created`)
  if (next) await writeSidecar(next).catch((e) => log(`sidecar update after share failed: ${errText(e)}`))
  return url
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
