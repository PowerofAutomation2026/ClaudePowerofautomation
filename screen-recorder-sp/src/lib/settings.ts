import type { RecordOptions, Settings } from '../types'
import { lsGet, lsSet, onScopeChange } from './scope'
import { createStore } from './store'

export const DEFAULT_SETTINGS: Settings = {
  keepLocal: true,
  retentionDays: 30,
  maxUploadMb: 100,
  requireConsent: true,
  watermark: false,
  maxMinutes: 60,
  displayName: '',
  storageBudgetGb: 5,
  brandColors: null,
  watermarkOrg: false,
  toured: false,
  tourVersion: '',
  seenVersion: '',
  uiVersion: 2,
  weeklyGoal: 3,
  celebrated: false,
  countdown: true,
  theme: 'light',
  view: 'grid',
}
export const DEFAULT_OPTIONS: RecordOptions = { micId: '', micOn: true, systemAudio: true, quality: 'hd', captions: false, noiseSuppression: true, echoCancellation: true, introCard: false, outroCard: false, cardTitle: '', autoPause: false, region: false, preset: '', prompter: { on: false, text: '', speed: 40, size: 26, mirror: false } }

const THEME_KEY = 'sr.theme'   // not per user: only avoids a flash of the wrong theme before sign-in is known
const THEME_V2 = 'sr.theme.v2'  // set once the device has been moved to the v1.2 default (light)
const bootTheme = (): Settings['theme'] => { try { return localStorage.getItem(THEME_V2) && localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light' } catch { return 'light' } }
/** Settings saved by v1.0 / v1.1 (no uiVersion) move to the light default once; after that the user's own choice sticks. */
export const migrateSettings = (st: Partial<Settings>): Partial<Settings> => {
  if (st.uiVersion === 2) return st
  const { theme: _old, ...rest } = st
  void _old
  return rest
}
const load = (): Settings => ({ ...DEFAULT_SETTINGS, theme: bootTheme(), ...migrateSettings(lsGet<Partial<Settings>>('settings', {})), uiVersion: 2 })
const loadOptions = (): RecordOptions => { const o = lsGet<Partial<RecordOptions>>('options', {}); return { ...DEFAULT_OPTIONS, ...o, prompter: { ...DEFAULT_OPTIONS.prompter, ...(o.prompter ?? {}) } } }

export const settingsStore = createStore<Settings>(load())
export const optionsStore = createStore<RecordOptions>(loadOptions())
let reloading = false
settingsStore.subscribe(() => {
  const s = settingsStore.get()
  document.documentElement.dataset.theme = s.theme
  if (reloading) return
  lsSet('settings', s)
  try { localStorage.setItem(THEME_KEY, s.theme); localStorage.setItem(THEME_V2, '1') } catch { /* ignore */ }
})
optionsStore.subscribe(() => { if (!reloading) lsSet('options', optionsStore.get()) })
document.documentElement.dataset.theme = settingsStore.get().theme

// Another user signed in: load THEIR settings (never carry the previous user's over).
onScopeChange(() => { reloading = true; settingsStore.set(load()); optionsStore.set(loadOptions()); reloading = false })
