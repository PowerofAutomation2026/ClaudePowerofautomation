import { createStore } from './store'

export interface Toast { id: number; kind: 'ok' | 'err' | 'info'; text: string; action?: { label: string; run: () => void } }
export const toastStore = createStore<Toast[]>([])
let seq = 1

export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action'], ms = kind === 'err' ? 9000 : 4500) {
  const id = seq++
  toastStore.set((t) => [...t.slice(-4), { id, kind, text, action }])
  setTimeout(() => dismissToast(id), ms)
}
export const dismissToast = (id: number) => toastStore.set((t) => t.filter((x) => x.id !== id))
