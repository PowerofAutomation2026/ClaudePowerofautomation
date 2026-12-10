import type { Page } from '../types'
import { createStore } from './store'

export interface UiState { page: Page; openId: string | null; palette: boolean; shortcuts: boolean; whatsNew: boolean }
export const uiStore = createStore<UiState>({ page: 'dashboard', openId: null, palette: false, shortcuts: false, whatsNew: false })
export const go = (page: Page) => uiStore.set((s) => ({ ...s, page, palette: false }))
export const openRecording = (id: string | null) => uiStore.set((s) => ({ ...s, openId: id }))

export interface ConfirmReq { title: string; message: string; confirmLabel: string; danger?: boolean; resolve: (ok: boolean) => void }
export const confirmStore = createStore<ConfirmReq | null>(null)
export const confirmAsk = (r: Omit<ConfirmReq, 'resolve'>): Promise<boolean> =>
  new Promise((resolve) => confirmStore.set({ ...r, resolve: (ok) => { confirmStore.set(null); resolve(ok) } }))
