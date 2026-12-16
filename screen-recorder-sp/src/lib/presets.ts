/** Recording presets: one click sets up the recorder for a typical job. */
import type { Category, RecordOptions } from '../types'
import { optionsStore, settingsStore } from './settings'

export interface Preset { id: string; label: string; hint: string; icon: 'bolt' | 'script' | 'sparkle'; options: Partial<RecordOptions>; maxMinutes: number; category: Category; tags: string[]; title: string }
export const PRESETS: Preset[] = [
  { id: 'bug', label: 'Quick bug report', hint: 'Small file · choose the area · 5 min', icon: 'bolt', maxMinutes: 5, category: 'Support', tags: ['bug'], title: 'Bug report',
    options: { quality: 'compact', micOn: true, systemAudio: false, captions: false, introCard: false, outroCard: false, region: true, autoPause: false } },
  { id: 'training', label: 'Training walkthrough', hint: 'Full HD · captions · intro and outro · pauses on silence', icon: 'script', maxMinutes: 60, category: 'Training', tags: ['training'], title: 'Training',
    options: { quality: 'fhd', micOn: true, systemAudio: true, captions: true, introCard: true, outroCard: true, region: false, autoPause: true } },
  { id: 'demo', label: 'Demo', hint: 'HD · system audio · intro card', icon: 'sparkle', maxMinutes: 30, category: 'Demo', tags: ['demo'], title: 'Demo',
    options: { quality: 'hd', micOn: true, systemAudio: true, captions: false, introCard: true, outroCard: false, region: false, autoPause: false } },
]
export const presetById = (id: string) => PRESETS.find((p) => p.id === id)
export function applyPreset(id: string) {
  const p = presetById(id)
  if (!p) { optionsStore.set((o) => ({ ...o, preset: '' })); return }
  optionsStore.set((o) => ({ ...o, ...p.options, preset: p.id }))
  settingsStore.set((s) => ({ ...s, maxMinutes: p.maxMinutes }))
}
