import type { RecordOptions, Settings } from '../types'
import { lsGet, lsSet, onScopeChange } from './scope'
import { createStore } from './store'

export const DEFAULT_SETTINGS: Settings = {
  folder: '/Apps/Video Recorder',
  keepLocal: true,
  retentionDays: 30,
  maxUploadMb: 100,
  requireConsent: false,
  watermark: false,
  shareScope: 'Organization',
  defaultSharing: 'private',
  maxMinutes: 60,
  displayName: '',
  storageBudgetGb: 5,
  brandColors: null,
  brandLogo: '',
  watermarkOrg: false,
  toured: false,
  celebrated: false,
  countdown: true,
  theme: 'dark',
  view: 'grid',
}
export const DEFAULT_OPTIONS: RecordOptions = { mode: 'both', cameraId: '', micId: '', micOn: true, systemAudio: true, quality: 'hd', corner: 'br', facing: 'user', captions: false, softFocus: false }

const THEME_KEY = 'vr.theme'   // not per user: only avoids a flash of the wrong theme before sign-in is known
const bootTheme = (): Settings['theme'] => { try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark' } catch { return 'dark' } }
const load = (): Settings => ({ ...DEFAULT_SETTINGS, theme: bootTheme(), ...lsGet<Partial<Settings>>('settings', {}) })
const loadOptions = (): RecordOptions => ({ ...DEFAULT_OPTIONS, ...lsGet<Partial<RecordOptions>>('options', {}) })

export const settingsStore = createStore<Settings>(load())
export const optionsStore = createStore<RecordOptions>(loadOptions())
let reloading = false
settingsStore.subscribe(() => {
  const s = settingsStore.get()
  document.documentElement.dataset.theme = s.theme
  if (reloading) return
  lsSet('settings', s)
  try { localStorage.setItem(THEME_KEY, s.theme) } catch { /* ignore */ }
})
optionsStore.subscribe(() => { if (!reloading) lsSet('options', optionsStore.get()) })
document.documentElement.dataset.theme = settingsStore.get().theme

// Another user signed in: load THEIR settings (never carry the previous user's over).
onScopeChange(() => { reloading = true; settingsStore.set(load()); optionsStore.set(loadOptions()); reloading = false })

/** Normalise a OneDrive folder path: leading slash, no trailing slash, no illegal characters. */
export const cleanFolder = (p: string) => {
  const parts = p.replace(/\\/g, '/').split('/').map((s) => s.replace(/["*:<>?|]+/g, '').trim()).filter(Boolean)
  return '/' + (parts.length ? parts.join('/') : 'Apps/Video Recorder')
}
