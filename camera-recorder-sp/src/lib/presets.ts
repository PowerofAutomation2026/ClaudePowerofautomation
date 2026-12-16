/** Recording presets: one click sets up the recorder for a typical job. */
import type { Category, RecordOptions } from '../types'
import { optionsStore, settingsStore } from './settings'

export interface Preset { id: string; label: string; hint: string; icon: 'bolt' | 'script' | 'sparkle'; options: Partial<RecordOptions>; maxMinutes: number; category: Category; tags: string[]; title: string }
export const PRESETS: Preset[] = [
  { id: 'quick', label: 'Quick message', hint: 'Small file · 5 min · no extras', icon: 'bolt', maxMinutes: 5, category: 'Other', tags: ['message'], title: 'Message',
    options: { quality: 'compact', micOn: true, captions: false, introCard: false, outroCard: false, autoPause: false, softFocus: false, camFilter: 'none' } },
  { id: 'training', label: 'Training', hint: 'Full HD · captions · intro and outro · pauses on silence', icon: 'script', maxMinutes: 60, category: 'Training', tags: ['training'], title: 'Training',
    options: { quality: 'fhd', micOn: true, captions: true, introCard: true, outroCard: true, autoPause: true, softFocus: false, camFilter: 'none' } },
  { id: 'interview', label: 'Interview', hint: 'HD · soft focus edges · intro card · 30 min', icon: 'sparkle', maxMinutes: 30, category: 'Meeting', tags: ['interview'], title: 'Interview',
    options: { quality: 'hd', micOn: true, captions: false, introCard: true, outroCard: false, autoPause: false, softFocus: true, camFilter: 'none' } },
]
export const presetById = (id: string) => PRESETS.find((p) => p.id === id)
export function applyPreset(id: string) {
  const p = presetById(id)
  if (!p) { optionsStore.set((o) => ({ ...o, preset: '' })); return }
  optionsStore.set((o) => ({ ...o, ...p.options, preset: p.id }))
  settingsStore.set((s) => ({ ...s, maxMinutes: p.maxMinutes }))
}
