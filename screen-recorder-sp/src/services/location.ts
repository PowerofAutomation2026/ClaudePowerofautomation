/**
 * WHERE recordings are saved: one SharePoint site + one document library. Found in this order, so most people never
 * choose anything:
 *   1. the administrator's preset (src/config/storage.json, written by the deploy script),
 *   2. what this user chose before (remembered on the device),
 *   3. auto-discovery: among the sites the connection offers, a library called "Screen Recordings" (or the preset
 *      library name) that holds the marker file `_screenrecorder.json` - used when exactly one is found,
 *   4. the three-step wizard (components/StorageWizard.tsx).
 * The marker file makes a chosen library discoverable for colleagues and for the same user on another device.
 */
import storage from '../config/storage.json'
import { audit } from '../lib/audit'
import { log } from '../lib/oplog'
import { lsDel, lsGet, lsSet } from '../lib/scope'
import { cleanLibraryName, cleanSiteUrl, normPath } from '../lib/spUrl'
import { createStore } from '../lib/store'
import * as sp from './sp'

export interface Location { site: string; siteTitle: string; library: string; libraryPath: string; libraryId: string; source: 'preset' | 'found' | 'chosen' }
export interface LocationState { status: 'local' | 'checking' | 'ready' | 'needed' | 'error'; loc: Location | null; detail: string; error: string; found: Location[] }

export const MARKER = '_screenrecorder.json'
export const presetSite = cleanSiteUrl(String((storage as { siteUrl?: string }).siteUrl ?? ''))
export const presetLibrary = cleanLibraryName(String((storage as { libraryName?: string }).libraryName ?? '')) || 'Screen Recordings'
export const retentionLabel = String((storage as { retentionLabel?: string }).retentionLabel ?? '').trim().slice(0, 120)

export const locationStore = createStore<LocationState>({ status: sp.cloudAvailable ? 'checking' : 'local', loc: null, detail: sp.cloudAvailable ? '' : 'Local mode', error: '', found: [] })
const set = (p: Partial<LocationState>) => locationStore.set((s) => ({ ...s, ...p }))
const errText = (e: unknown) => String((e as Error)?.message ?? e)
export const currentLocation = () => locationStore.get().loc
export const recentSites = () => lsGet<sp.Site[]>('recentSites', [])
const rememberSite = (s: sp.Site) => lsSet('recentSites', [s, ...recentSites().filter((x) => x.url.toLowerCase() !== s.url.toLowerCase())].slice(0, 6))

async function readMarker(site: string, libraryPath: string): Promise<{ library?: string; libraryPath?: string } | null> {
  const raw = await sp.readByPath(site, `${libraryPath}/${MARKER}`)
  if (raw == null) return null
  try { return await sp.toJson<{ library?: string }>(raw) } catch { return {} }
}
/** Writes the marker when the library has none yet. Best effort: a read-only member simply cannot, which is fine. */
async function ensureMarker(loc: Location, who: string): Promise<void> {
  try {
    if (await readMarker(loc.site, loc.libraryPath)) return
    await sp.writeHelper(loc.site, loc.libraryPath, MARKER, JSON.stringify({ schema: 'screen-recorder-library/1', app: 'Screen Recorder', library: loc.library, libraryPath: loc.libraryPath, createdBy: who, createdAt: new Date().toISOString(), note: 'Marks this library as the place where the Screen Recorder app saves recordings. Recordings are write-once records: the app never changes or deletes them.' }, null, 1))
    log(`storage: marker ${MARKER} written to ${loc.libraryPath}`)
  } catch (e) { log(`storage: the marker file could not be written (${errText(e).slice(0, 140)}) - the library still works`) }
}

let seq = 0
/** Finds the storage location for the signed-in user. Resolves when the status is final for now. */
export async function resolveLocation(who: string): Promise<LocationState> {
  if (!sp.cloudAvailable) { set({ status: 'local', loc: null, detail: 'Local mode' }); return locationStore.get() }
  const my = ++seq
  set({ status: 'checking', error: '', found: [] })
  const done = (p: Partial<LocationState>) => { if (my === seq) { set(p); log(`storage: ${p.status} - ${p.detail ?? p.error ?? ''}`) } return locationStore.get() }
  try {
    // 1. administrator preset
    if (presetSite) {
      let lib: sp.Library | null = null
      try { lib = await sp.libraryByTitle(presetSite, presetLibrary) } catch (e) { log(`storage: preset library lookup failed - ${errText(e).slice(0, 140)}`) }
      if (!lib && sp.restAvailable) {
        try { lib = await sp.createLibrary(presetSite, presetLibrary); log(`storage: created the library "${presetLibrary}" on the preset site`) }
        catch (e) { return done({ status: 'error', loc: null, error: `Your administrator chose ${presetSite} for recordings, but the library "${presetLibrary}" is not there and could not be created. ${errText(e)}`, detail: 'preset site without the library' }) }
      }
      const loc: Location = { site: presetSite, siteTitle: presetSite.split('/').pop() || presetSite, library: lib?.title ?? presetLibrary, libraryPath: lib?.path ?? normPath(presetLibrary), libraryId: lib?.id ?? '', source: 'preset' }
      void ensureMarker(loc, who)
      return done({ status: 'ready', loc, detail: `set by your administrator: ${loc.site} > ${loc.library}` })
    }
    // 2. this user's earlier choice
    const saved = lsGet<Location | null>('location', null)
    if (saved?.site && saved.libraryPath) return done({ status: 'ready', loc: saved, detail: `chosen earlier: ${saved.site} > ${saved.library}` })
    // 3. auto-discovery through the marker file
    let sites: sp.Site[] = []
    try { sites = (await sp.listSites()).slice(0, 30) } catch (e) { log(`storage: sites could not be listed - ${errText(e).slice(0, 140)}`) }
    const found: Location[] = []
    const queue = [...sites]
    const worker = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        try {
          const m = await readMarker(s.url, normPath(presetLibrary))
          if (m) found.push({ site: s.url, siteTitle: s.title, library: String(m.library ?? presetLibrary), libraryPath: normPath(String(m.libraryPath ?? presetLibrary)), libraryId: '', source: 'found' })
        } catch (e) { log(`storage: ${s.url} skipped - ${errText(e).slice(0, 100)}`) }
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()])
    if (found.length === 1) {
      lsSet('location', found[0]); rememberSite({ url: found[0].site, title: found[0].siteTitle })
      return done({ status: 'ready', loc: found[0], detail: `found automatically: ${found[0].site} > ${found[0].library} (marker file)` })
    }
    return done({ status: 'needed', loc: null, found, detail: found.length ? `${found.length} prepared libraries found - please choose one` : `no prepared library among ${sites.length} sites - please choose where to save` })
  } catch (e) { return done({ status: 'error', loc: null, error: errText(e), detail: 'lookup failed' }) }
}

/** The wizard's result (or a change in Settings > Storage). */
export async function chooseLocation(site: sp.Site, lib: sp.Library, who: string): Promise<Location> {
  const loc: Location = { site: site.url, siteTitle: site.title, library: lib.title, libraryPath: lib.path, libraryId: lib.id, source: 'chosen' }
  seq++
  lsSet('location', loc); rememberSite(site)
  await ensureMarker(loc, who)
  set({ status: 'ready', loc, error: '', detail: `chosen by you: ${loc.site} > ${loc.library}` })
  audit('storage', loc.library, `recordings are now saved to ${loc.site} > ${loc.library}`)
  return loc
}
/** Settings > Storage > "Change": back to the wizard. Existing records stay where they are. */
export function forgetLocation() {
  if (presetSite) return
  seq++
  lsDel('location')
  set({ status: 'needed', loc: null, found: [], detail: 'choose where to save' })
}
