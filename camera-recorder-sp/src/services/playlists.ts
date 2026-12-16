/**
 * Playlists: ordered lists of recordings. Kept per user in localStorage and, with SharePoint bound, in
 * `<Library>/<user>/_playlists.json`. Playlists are personal lists, NOT records: they may change.
 */
import type { Playlist, Recording } from '../types'
import { fmtDuration } from '../lib/format'
import { log } from '../lib/oplog'
import { lsGet, lsSet, onScopeChange } from '../lib/scope'
import { createStore } from '../lib/store'
import { userDir } from './cloudstate'
import { currentLocation } from './location'
import * as cloud from './sp'
import { currentUserId } from './identity'

const load = () => lsGet<Playlist[]>('playlists', [])
export const playlistStore = createStore<Playlist[]>(load())
let ready = false, applying = false, timer: ReturnType<typeof setTimeout> | undefined
onScopeChange(() => { ready = false; applying = true; playlistStore.set(load()); applying = false })

const valid = (p: Partial<Playlist>): p is Playlist => !!p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.items)
/** Merge by id, the newer `updatedAt` wins. */
export async function hydratePlaylists(): Promise<void> {
  ready = false
  if (!cloud.cloudAvailable) return
  const uid = currentUserId()
  try {
    const loc = currentLocation(), dir = userDir()
    if (!loc || !dir) return
    const raw = await cloud.readByPath(loc.site, `${dir}/_playlists.json`)
    if (uid !== currentUserId()) return
    const remote = raw == null ? [] : ((await cloud.toJson<{ playlists?: Playlist[]; deleted?: string[] }>(raw)).playlists ?? []).filter(valid)
    const byId = new Map<string, Playlist>(remote.map((p) => [p.id, p]))
    for (const p of playlistStore.get()) { const r = byId.get(p.id); if (!r || (p.updatedAt ?? '') > (r.updatedAt ?? '')) byId.set(p.id, p) }
    const gone = new Set(lsGet<string[]>('playlistsDeleted', []))
    applying = true; playlistStore.set([...byId.values()].filter((p) => !gone.has(p.id)).sort((a, b) => a.name.localeCompare(b.name))); applying = false
    lsSet('playlists', playlistStore.get())
    ready = true
    log(`playlists: ${playlistStore.get().length} (SharePoint had ${remote.length})`)
  } catch (e) { log(`playlists: could not be read from SharePoint - ${String((e as Error)?.message ?? e).slice(0, 140)}`) }
}
playlistStore.subscribe(() => {
  if (applying) return
  lsSet('playlists', playlistStore.get())
  if (!ready || !cloud.cloudAvailable) return
  clearTimeout(timer)
  timer = setTimeout(() => {
    const loc = currentLocation(), dir = userDir()
    if (!loc || !dir) return
    const body = JSON.stringify({ schema: 'camera-recorder-playlists/1', ownerId: currentUserId(), updatedAt: new Date().toISOString(), playlists: playlistStore.get() })
    void cloud.writeHelper(loc.site, dir, '_playlists.json', body).then(() => log('playlists: saved to SharePoint'), (e) => log(`playlists: save failed - ${String((e as Error)?.message ?? e)}`))
  }, 1200)
})

const now = () => new Date().toISOString()
const edit = (id: string, f: (p: Playlist) => Playlist) => playlistStore.set((all) => all.map((p) => (p.id === id ? { ...f(p), updatedAt: now() } : p)))
export function createPlaylist(name: string, items: string[] = []): Playlist {
  const p: Playlist = { id: `pl-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, name: name.trim().slice(0, 60) || 'Playlist', items: [...new Set(items)], updatedAt: now() }
  playlistStore.set((all) => [...all, p])
  return p
}
export const renamePlaylist = (id: string, name: string) => edit(id, (p) => ({ ...p, name: name.trim().slice(0, 60) || p.name }))
export const addToPlaylist = (id: string, items: string[]) => edit(id, (p) => ({ ...p, items: [...new Set([...p.items, ...items])] }))
export const removeFromPlaylist = (id: string, item: string) => edit(id, (p) => ({ ...p, items: p.items.filter((x) => x !== item) }))
export const moveInPlaylist = (id: string, index: number, by: number) => edit(id, (p) => {
  const to = index + by
  if (to < 0 || to >= p.items.length) return p
  const items = p.items.slice(); const [x] = items.splice(index, 1); items.splice(to, 0, x)
  return { ...p, items }
})
export function deletePlaylist(id: string) {
  lsSet('playlistsDeleted', [...new Set([...lsGet<string[]>('playlistsDeleted', []), id])].slice(-200))
  playlistStore.set((all) => all.filter((p) => p.id !== id))
}

/** The playlist as text for chat / email, and as HTML for rich paste. Items without a link are listed by title only. */
export function playlistText(p: Playlist, recs: Recording[], links: Record<string, string>): { text: string; html: string } {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  const rows = p.items.map((id) => recs.find((r) => r.id === id)).filter((r): r is Recording => !!r)
  const total = rows.reduce((n, r) => n + r.durationMs, 0)
  const text = [`${p.name} - ${rows.length} video${rows.length === 1 ? '' : 's'}, ${fmtDuration(total)}`, '', ...rows.map((r, i) => `${i + 1}. ${r.title} (${fmtDuration(r.durationMs)})${links[r.id] ? `\n   ${links[r.id]}` : ''}`)].join('\n')
  const html = `<p><b>${esc(p.name)}</b> - ${rows.length} video${rows.length === 1 ? '' : 's'}, ${fmtDuration(total)}</p><ol>${rows.map((r) => `<li>${links[r.id] ? `<a href="${esc(links[r.id])}">${esc(r.title)}</a>` : esc(r.title)} (${fmtDuration(r.durationMs)})</li>`).join('')}</ol>`
  return { text, html }
}
