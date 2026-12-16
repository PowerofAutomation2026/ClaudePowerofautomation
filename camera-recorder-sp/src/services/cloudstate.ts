/**
 * Per-user state in SharePoint, next to the user's recordings (`<Library>/<user>/`):
 *   _settings.json            helper file, may be replaced (it is not a record)
 *   _audit/<time>-<id>.json   APPEND-ONLY: every batch of audit entries becomes a new file; nothing is rewritten
 */
import type { AuditEntry, Settings } from '../types'
import { auditOutbox, auditStore, mergeAudit, onAudit } from '../lib/audit'
import { log } from '../lib/oplog'
import { lsGet, lsSet } from '../lib/scope'
import { migrateSettings, settingsStore } from '../lib/settings'
import { userFolder } from '../lib/spUrl'
import { currentUserId, userStore } from './identity'
import { currentLocation } from './location'
import * as sp from './sp'

const errText = (e: unknown) => String((e as Error)?.message ?? e)
let settingsReady = false, auditReady = false, applying = false
let sTimer: ReturnType<typeof setTimeout> | undefined, aTimer: ReturnType<typeof setTimeout> | undefined
let chain: Promise<void> = Promise.resolve()
let lastSettings = ''
export const cloudStateInfo = { settings: 'not loaded', audit: 'not loaded' }
export const userDir = (): string | null => { const l = currentLocation(); const u = userStore.get(); return l ? `${l.libraryPath}/${userFolder(u.upn, u.id)}` : null }

export async function hydrateCloudState(): Promise<void> {
  settingsReady = auditReady = false
  clearTimeout(sTimer); clearTimeout(aTimer)
  const loc = currentLocation(), dir = userDir()
  if (!sp.cloudAvailable || !loc || !dir) return
  const uid = currentUserId()
  try {
    const raw = await sp.readByPath(loc.site, `${dir}/_settings.json`)
    const f = raw == null ? null : await sp.toJson<{ ownerId?: string; settings?: Partial<Settings> }>(raw)
    if (uid !== currentUserId()) return
    if (f?.settings && (!f.ownerId || f.ownerId === uid)) {
      applying = true
      settingsStore.set((cur) => ({ ...cur, ...migrateSettings(f.settings!), uiVersion: 2 }))
      applying = false
      cloudStateInfo.settings = 'loaded from SharePoint (_settings.json)'
    } else cloudStateInfo.settings = 'no _settings.json yet - created on the first change'
    lastSettings = JSON.stringify(settingsStore.get())
    settingsReady = true
  } catch (e) { cloudStateInfo.settings = `could not be read: ${errText(e).slice(0, 160)} - kept on this device only` }
  log(`settings: ${cloudStateInfo.settings}`)
  void (async () => {
    try {
      const listing = await sp.listFolder(loc.site, `${dir}/_audit`)
      const seen = new Set(lsGet<string[]>('auditSeen', []))
      const fresh = listing.files.filter((f) => /\.json$/i.test(f.name) && !seen.has(f.name)).sort((a, b) => b.name.localeCompare(a.name)).slice(0, 80)
      let n = 0
      for (const f of fresh) {
        try {
          const j = await sp.toJson<{ ownerId?: string; entries?: AuditEntry[] }>(await sp.readByPath(loc.site, f.path))
          if (uid !== currentUserId()) return
          if (j?.entries && (!j.ownerId || j.ownerId === uid)) { applying = true; mergeAudit(j.entries); applying = false; n += j.entries.length }
          seen.add(f.name)
        } catch (e) { log(`audit: ${f.name} skipped - ${errText(e).slice(0, 100)}`) }
      }
      lsSet('auditSeen', [...seen].slice(-2000))
      cloudStateInfo.audit = `append-only batches in SharePoint: ${listing.files.length} files${n ? `, ${n} entries loaded now` : ''}`
      auditReady = true
      if (auditOutbox.take().length) scheduleAudit()
    } catch (e) { cloudStateInfo.audit = `could not be read: ${errText(e).slice(0, 160)}`; auditReady = true }
    log(`audit: ${cloudStateInfo.audit}`)
  })()
}

function scheduleSettings() {
  clearTimeout(sTimer)
  sTimer = setTimeout(() => {
    chain = chain.then(async () => {
      const now = JSON.stringify(settingsStore.get())
      const loc = currentLocation(), dir = userDir()
      if (now === lastSettings || !loc || !dir) return
      try {
        const ok = await sp.writeHelper(loc.site, dir, '_settings.json', JSON.stringify({ schema: 'screen-recorder-settings/1', ownerId: currentUserId(), ownerUpn: userStore.get().upn, updatedAt: new Date().toISOString(), settings: settingsStore.get() }))
        lastSettings = now
        log(ok ? 'settings: saved to SharePoint' : 'settings: kept on this device (the helper file cannot be replaced here)')
      } catch (e) { log(`settings: save failed - ${errText(e)}`) }
    })
  }, 1200)
}
function scheduleAudit() {
  clearTimeout(aTimer)
  aTimer = setTimeout(() => {
    chain = chain.then(async () => {
      const loc = currentLocation(), dir = userDir()
      const entries = auditOutbox.take()
      if (!loc || !dir || !entries.length) return
      const name = `${new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15)}-${Math.random().toString(36).slice(2, 7)}.json`
      try {
        await sp.createFile(loc.site, `${dir}/_audit`, name, new Blob([JSON.stringify({ schema: 'screen-recorder-audit/1', ownerId: currentUserId(), ownerUpn: userStore.get().upn, writtenAt: new Date().toISOString(), entries })], { type: 'application/json' }))
        auditOutbox.drop(entries.length)
        lsSet('auditSeen', [...lsGet<string[]>('auditSeen', []), name].slice(-2000))
        log(`audit: ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} appended as _audit/${name}`)
      } catch (e) { log(`audit: batch not written - ${errText(e)}`) }
    })
  }, 3000)
}
/** Resolves when pending settings / audit writes are done (tests, and before the window closes). */
export const flushCloudState = () => chain

settingsStore.subscribe(() => { if (settingsReady && !applying && sp.cloudAvailable) scheduleSettings() })
onAudit(() => { if (auditReady && !applying && sp.cloudAvailable && auditStore.get().length) scheduleAudit() })
