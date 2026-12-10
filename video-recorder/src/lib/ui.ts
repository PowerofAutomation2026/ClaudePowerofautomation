import type { MeetingInfo, Page } from '../types'
import { createStore } from './store'

export interface UiState { page: Page; openId: string | null; palette: boolean; shortcuts: boolean; whatsNew: boolean; shareId: string | null; thumbId: string | null; playing: { playlist: string; index: number } | null }
export const uiStore = createStore<UiState>({ page: 'dashboard', openId: null, palette: false, shortcuts: false, whatsNew: false, shareId: null, thumbId: null, playing: null })
export const openShare = (id: string | null) => uiStore.set((s) => ({ ...s, shareId: id }))
export const openThumbDesigner = (id: string | null) => uiStore.set((s) => ({ ...s, thumbId: id }))
export const playPlaylist = (playlist: string | null, index = 0) => uiStore.set((s) => ({ ...s, playing: playlist ? { playlist, index } : null }))

/** What the next recording is for: a meeting from the calendar and / or a reply to another recording. */
export interface RecordContext { meeting: MeetingInfo | null; replyTo: string | null }
export const contextStore = createStore<RecordContext>({ meeting: null, replyTo: null })
export const clearContext = () => contextStore.set({ meeting: null, replyTo: null })
export const go = (page: Page) => uiStore.set((s) => ({ ...s, page, palette: false }))
export const openRecording = (id: string | null) => uiStore.set((s) => ({ ...s, openId: id }))

export interface ConfirmReq { title: string; message: string; confirmLabel: string; danger?: boolean; resolve: (ok: boolean) => void }
export const confirmStore = createStore<ConfirmReq | null>(null)
export const confirmAsk = (r: Omit<ConfirmReq, 'resolve'>): Promise<boolean> =>
  new Promise((resolve) => confirmStore.set({ ...r, resolve: (ok) => { confirmStore.set(null); resolve(ok) } }))
