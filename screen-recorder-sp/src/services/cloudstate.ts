/**
 * Settings and the audit log also live in the user's OneDrive (`<folder>/settings.json`, `<folder>/audit.json`),
 * because the Power Apps host does not guarantee that browser storage survives a reload. Writes are debounced.
 * A small copy of the settings is always kept in the DEFAULT folder too, so a custom folder can be found again.
 */
import type { AuditEntry, Settings } from '../types'
import { auditStore, mergeAudit } from '../lib/audit'
import { log } from '../lib/oplog'
import { cleanFolder, DEFAULT_SETTINGS, migrateSettings, settingsStore } from '../lib/settings'
import * as cloud from './cloud'
import { currentUserId, userStore } from './identity'

const errText = (e: unknown) => String((e as Error)?.message ?? e)
const json = (o: unknown) => new Blob([JSON.stringify(o)], { type: 'application/json' })
let settingsReady = false, auditReady = false, applying = false
let sTimer: ReturnType<typeof setTimeout> | undefined, aTimer: ReturnType<typeof setTimeout> | undefined
let chain: Promise<void> = Promise.resolve()
let lastSettings = '', lastAuditTop = ''
export const cloudStateInfo = { settings: 'not loaded', audit: 'not loaded' }

async function readJson<T>(path: string): Promise<T | null> {
  const raw = await cloud.readByPath(path)
  return raw == null ? null : cloud.toJson<T>(raw)
}
const settingsBody = () => ({ schema: 'video-recorder-settings/1', ownerId: currentUserId(), ownerUpn: userStore.get().upn, updatedAt: new Date().toISOString(), settings: settingsStore.get() })

/** Loads settings + audit from OneDrive. Until this has run, nothing is written (cloud data is never overwritten with defaults). */
export async function hydrateCloudState(): Promise<void> {
  settingsReady = auditReady = false
  clearTimeout(sTimer); clearTimeout(aTimer)
  if (!cloud.cloudAvailable) return
  const uid = currentUserId()
  const def = DEFAULT_SETTINGS.folder
  try {
    type SFile = { ownerId?: string; settings?: Partial<Settings> }
    let f = await readJson<SFile>(`${def}/settings.json`)
    const pointed = f?.settings?.folder ? cleanFolder(f.settings.folder) : def
    if (pointed !== def) f = (await readJson<SFile>(`${pointed}/settings.json`).catch(() => null)) ?? f
    if (uid !== currentUserId()) return
    if (f?.settings && (!f.ownerId || f.ownerId === uid)) {
      applying = true
      settingsStore.set((cur) => ({ ...cur, ...migrateSettings(f!.settings!), uiVersion: 2, folder: cleanFolder(f!.settings!.folder ?? cur.folder) }))
      applying = false
      cloudStateInfo.settings = `loaded from OneDrive (${pointed}/settings.json)`
    } else cloudStateInfo.settings = 'no settings.json yet - will be created on the first change'
    lastSettings = JSON.stringify(settingsStore.get())
    settingsReady = true
  } catch (e) { cloudStateInfo.settings = `could not be read: ${errText(e).slice(0, 160)} - not syncing settings this session`; }
  log(`settings: ${cloudStateInfo.settings}`)
  void (async () => {
    try {
      const folder = cleanFolder(settingsStore.get().folder)
      const f = await readJson<{ ownerId?: string; entries?: AuditEntry[] }>(`${folder}/audit.json`)
      if (uid !== currentUserId()) return
      if (f?.entries && (!f.ownerId || f.ownerId === uid)) { applying = true; mergeAudit(f.entries); applying = false; cloudStateInfo.audit = `loaded from OneDrive (${f.entries.length} entries)` }
      else cloudStateInfo.audit = 'no audit.json yet'
      lastAuditTop = auditStore.get()[0]?.at ?? ''
      auditReady = true
      if (auditStore.get().length && (f?.entries?.length ?? 0) !== auditStore.get().length) scheduleAudit()
    } catch (e) { cloudStateInfo.audit = `could not be read: ${errText(e).slice(0, 160)} - not syncing the audit log this session` }
    log(`audit: ${cloudStateInfo.audit}`)
  })()
}

function scheduleSettings() {
  clearTimeout(sTimer)
  sTimer = setTimeout(() => {
    chain = chain.then(async () => {
      const now = JSON.stringify(settingsStore.get())
      if (now === lastSettings) return
      try {
        const folder = cleanFolder(settingsStore.get().folder)
        await cloud.writeByPath(folder, 'settings.json', json(settingsBody()))
        if (folder !== DEFAULT_SETTINGS.folder) await cloud.writeByPath(DEFAULT_SETTINGS.folder, 'settings.json', json(settingsBody()))
        lastSettings = now
        log('settings: saved to OneDrive')
      } catch (e) { log(`settings: save failed - ${errText(e)}`) }
    })
  }, 1200)
}
function scheduleAudit() {
  clearTimeout(aTimer)
  aTimer = setTimeout(() => {
    chain = chain.then(async () => {
      try {
        await cloud.writeByPath(cleanFolder(settingsStore.get().folder), 'audit.json', json({ schema: 'video-recorder-audit/1', ownerId: currentUserId(), ownerUpn: userStore.get().upn, updatedAt: new Date().toISOString(), entries: auditStore.get().slice(0, 1000) }))
        lastAuditTop = auditStore.get()[0]?.at ?? ''
        log(`audit: saved to OneDrive (${Math.min(1000, auditStore.get().length)} entries)`)
      } catch (e) { log(`audit: save failed - ${errText(e)}`) }
    })
  }, 2500)
}
/** Resolves when pending settings / audit writes are done (used by tests and before the window closes). */
export const flushCloudState = () => chain

settingsStore.subscribe(() => { if (settingsReady && !applying && cloud.cloudAvailable) scheduleSettings() })
auditStore.subscribe(() => { if (auditReady && !applying && cloud.cloudAvailable && (auditStore.get()[0]?.at ?? '') !== lastAuditTop) scheduleAudit() })
