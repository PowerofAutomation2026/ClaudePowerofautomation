import type { RecordOptions, Settings } from '../types'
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
  countdown: true,
  theme: 'dark',
  view: 'grid',
}
export const DEFAULT_OPTIONS: RecordOptions = { mode: 'both', cameraId: '', micId: '', micOn: true, systemAudio: true, quality: 'hd', corner: 'br', facing: 'user' }

const KEY = 'vr.settings.v1'
const OPT_KEY = 'vr.options.v1'

function load<T extends object>(key: string, defaults: T): T {
  try { return { ...defaults, ...(JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<T>) } } catch { return defaults }
}
const save = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* storage blocked */ } }

export const settingsStore = createStore<Settings>(load(KEY, DEFAULT_SETTINGS))
settingsStore.subscribe(() => {
  save(KEY, settingsStore.get())
  document.documentElement.dataset.theme = settingsStore.get().theme
})
document.documentElement.dataset.theme = settingsStore.get().theme

export const optionsStore = createStore<RecordOptions>(load(OPT_KEY, DEFAULT_OPTIONS))
optionsStore.subscribe(() => save(OPT_KEY, optionsStore.get()))

/** Normalise a OneDrive folder path: leading slash, no trailing slash, no illegal characters. */
export const cleanFolder = (p: string) => {
  const parts = p.replace(/\\/g, '/').split('/').map((s) => s.replace(/["*:<>?|]+/g, '').trim()).filter(Boolean)
  return '/' + (parts.length ? parts.join('/') : 'Apps/Video Recorder')
}
