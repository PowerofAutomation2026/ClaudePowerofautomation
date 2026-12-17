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
  textSize: 100,
}
export const DEFAULT_OPTIONS: RecordOptions = {
  mode: 'standard',
  testimonial: { theme: 'navy', background: 'auto', name: '', jobTitle: '', location: '', questions: [] },
  social: { aspect: '9:16', captions: true, captionStyle: 'bold', guides: true, hook: '', endCard: false, cta: 'Follow us', link: '', maxSec: 30 },
  cameraId: '', micId: '', micOn: true, facing: 'user', camFilter: 'none', softFocus: false, quality: 'hd', captions: false, noiseSuppression: true, echoCancellation: true, introCard: false, outroCard: false, cardTitle: '', autoPause: false, preset: '', prompter: { on: false, text: '', speed: 40, size: 26, mirror: false } }

export const TEXT_SIZES = [90, 100, 115, 130] as const
const SIZE_KEY = 'cr.textSize'   // per device, like the theme: applied before the user is known
const bootSize = (): Settings['textSize'] => { try { const n = Number(localStorage.getItem(SIZE_KEY)); return (TEXT_SIZES as readonly number[]).includes(n) ? (n as Settings['textSize']) : 100 } catch { return 100 } }
/** Text size = CSS zoom on the root element. --z lets viewport-based lengths (vh/vw) stay the size of the real window. */
const applySize = (pct: number) => {
  const z = (TEXT_SIZES as readonly number[]).includes(pct) ? pct / 100 : 1
  const el = document.documentElement
  el.style.setProperty('--z', String(z))
  ;(el.style as CSSStyleDeclaration & { zoom: string }).zoom = z === 1 ? '' : String(z)
  el.dataset.textSize = String(Math.round(z * 100))
}
const THEME_KEY = 'cr.theme'   // not per user: only avoids a flash of the wrong theme before sign-in is known
const THEME_V2 = 'cr.theme.v2'  // set once the device has been moved to the v1.2 default (light)
const bootTheme = (): Settings['theme'] => { try { return localStorage.getItem(THEME_V2) && localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light' } catch { return 'light' } }
/** Settings saved by v1.0 / v1.1 (no uiVersion) move to the light default once; after that the user's own choice sticks. */
export const migrateSettings = (st: Partial<Settings>): Partial<Settings> => {
  if (st.uiVersion === 2) return st
  const { theme: _old, ...rest } = st
  void _old
  return rest
}
const load = (): Settings => ({ ...DEFAULT_SETTINGS, theme: bootTheme(), textSize: bootSize(), ...migrateSettings(lsGet<Partial<Settings>>('settings', {})), uiVersion: 2 })
const loadOptions = (): RecordOptions => { const o = lsGet<Partial<RecordOptions>>('options', {}); return {
  ...DEFAULT_OPTIONS, ...o, prompter: { ...DEFAULT_OPTIONS.prompter, ...(o.prompter ?? {}) },
  mode: o.mode === 'testimonial' || o.mode === 'social' ? o.mode : 'standard',
  testimonial: { ...DEFAULT_OPTIONS.testimonial, ...(o.testimonial ?? {}), questions: Array.isArray(o.testimonial?.questions) ? o.testimonial.questions.map(String).slice(0, 5) : [] },
  social: { ...DEFAULT_OPTIONS.social, ...(o.social ?? {}) },
} }

export const settingsStore = createStore<Settings>(load())
export const optionsStore = createStore<RecordOptions>(loadOptions())
let reloading = false
settingsStore.subscribe(() => {
  const s = settingsStore.get()
  document.documentElement.dataset.theme = s.theme
  applySize(s.textSize)
  if (reloading) return
  lsSet('settings', s)
  try { localStorage.setItem(THEME_KEY, s.theme); localStorage.setItem(THEME_V2, '1'); localStorage.setItem(SIZE_KEY, String(s.textSize)) } catch { /* ignore */ }
})
optionsStore.subscribe(() => { if (!reloading) lsSet('options', optionsStore.get()) })
document.documentElement.dataset.theme = settingsStore.get().theme
applySize(settingsStore.get().textSize)

// Another user signed in: load THEIR settings (never carry the previous user's over).
onScopeChange(() => { reloading = true; settingsStore.set(load()); optionsStore.set(loadOptions()); reloading = false })
