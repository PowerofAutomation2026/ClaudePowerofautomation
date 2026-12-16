/**
 * "Open in OneDrive": finds the base URL of the signed-in user's OneDrive (no app registration - only values the
 * connectors hand back anyway), caches it per user, and opens folder / file pages in a new tab.
 *
 * Sources, best first (the one in use is shown in Diagnostics):
 *   1. `mySite` from the Office 365 Users profile
 *   2. the web URL of an uploaded item, if the OneDrive connector returns one
 *   3. a sharing link created for one of the user's files (same host, same /personal/<segment>/)
 *   4. the UPN, only for *.onmicrosoft.com accounts (best effort)
 * URL shapes: see lib/onedriveUrl.ts.
 */
import type { Recording } from '../types'
import { audit } from '../lib/audit'
import { baseFromUpn, FALLBACK_URL, fileUrl, folderUrl, parseOneDriveUrl, type OneDriveBase } from '../lib/onedriveUrl'
import { log } from '../lib/oplog'
import { lsGet, lsSet, onScopeChange } from '../lib/scope'
import { cleanFolder, settingsStore } from '../lib/settings'
import { createStore } from '../lib/store'
import { toast } from '../lib/toast'

interface Known { base: OneDriveBase | null; source: string }
const RANK = ['mySite', 'item web URL', 'sharing link', 'UPN']
const rank = (source: string) => { const i = RANK.findIndex((r) => source.includes(r)); return i < 0 ? 9 : i }
const load = (): Known => lsGet<Known>('onedriveBase', { base: null, source: '' })
export const oneDriveStore = createStore<Known>(load())
onScopeChange(() => oneDriveStore.set(load()))

function adopt(base: OneDriveBase | null, source: string) {
  if (!base) return
  const cur = oneDriveStore.get()
  if (cur.base && rank(cur.source) <= rank(source) && !(rank(cur.source) === rank(source) && (cur.base.origin !== base.origin || cur.base.segment !== base.segment))) return
  oneDriveStore.set({ base, source })
  lsSet('onedriveBase', { base, source })
  log(`onedrive: base URL ${base.origin}/personal/${base.segment}/ (from ${source})`)
}
/** Feed any URL that may reveal the user's OneDrive site (mySite, item web URL, sharing link). */
export function learnOneDriveBase(url: string | undefined | null, source: string) {
  const b = parseOneDriveUrl(url)
  if (b) adopt(b, source)
}
export function learnFromUpn(upn: string) { adopt(baseFromUpn(upn), 'UPN of an *.onmicrosoft.com account (best effort)') }

export const oneDriveInfo = (): string => {
  const k = oneDriveStore.get()
  return k.base ? `${k.base.origin}/personal/${k.base.segment}/ - source: ${k.source}` : 'not known yet - "Open in OneDrive" falls back to office.com until a profile (mySite) or a sharing link reveals it'
}

const folderOf = (r?: Recording) => (r?.cloud?.path ? r.cloud.path.replace(/\/[^/]+$/, '') : cleanFolder(settingsStore.get().folder))
export const oneDriveFolderUrl = (r?: Recording): string | null => { const b = oneDriveStore.get().base; return b ? folderUrl(b, folderOf(r)) : null }
export const oneDriveFileUrl = (r: Recording): string | null => {
  const b = oneDriveStore.get().base
  if (!r.cloud?.path) return null
  return b ? fileUrl(b, r.cloud.path) : null
}

function openTab(url: string | null, what: string): boolean {
  const target = url ?? FALLBACK_URL
  window.open(target, '_blank', 'noopener')
  if (!url) toast(`The address of your OneDrive is not known yet, so OneDrive's start page was opened instead. ${what} is in "${folderOf()}".`, 'info', undefined, 9000)
  return !!url
}
export function openFileInOneDrive(r: Recording): boolean {
  if (!r.cloud) { toast('This recording is not in OneDrive yet.', 'info'); return false }
  audit('opened', r.title, 'file opened in OneDrive')
  return openTab(oneDriveFileUrl(r), `"${r.title}"`)
}
export function openFolderInOneDrive(r?: Recording): boolean {
  if (r) audit('opened', r.title, 'folder opened in OneDrive')
  return openTab(oneDriveFolderUrl(r), 'The folder')
}
