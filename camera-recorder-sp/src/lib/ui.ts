import type { MeetingInfo, Page } from '../types'
import { incomingRequest, type RecordingRequest } from './dev'
import { createStore } from './store'

export interface UiState { page: Page; openId: string | null; palette: boolean; shortcuts: boolean; whatsNew: boolean; shareId: string | null; certId: string | null; requestOpen: boolean; orgSetup: boolean; playing: { playlist: string; index: number } | null }
export const uiStore = createStore<UiState>({ page: 'dashboard', openId: null, palette: false, shortcuts: false, whatsNew: false, shareId: null, certId: null, requestOpen: false, orgSetup: false, playing: null })
export const openShare = (id: string | null) => uiStore.set((s) => ({ ...s, shareId: id }))
export const openCertificate = (id: string | null) => uiStore.set((s) => ({ ...s, certId: id }))
export const openRequest = (open: boolean) => uiStore.set((s) => ({ ...s, requestOpen: open }))
export const playPlaylist = (playlist: string | null, index = 0) => uiStore.set((s) => ({ ...s, playing: playlist ? { playlist, index } : null }))

/** What the next recording is for: a meeting from the calendar, a reply to another recording, or a request somebody sent. */
export interface RecordContext { meeting: MeetingInfo | null; replyTo: string | null; request: RecordingRequest | null }
export const contextStore = createStore<RecordContext>({ meeting: null, replyTo: null, request: incomingRequest })
export const clearContext = () => contextStore.set({ meeting: null, replyTo: null, request: null })
/** Opens the admin setup (organisation-wide storage setting). */
export const openOrgSetup = (open: boolean) => uiStore.set((s) => ({ ...s, orgSetup: open }))
export const go = (page: Page) => uiStore.set((s) => ({ ...s, page, palette: false }))
export const openRecording = (id: string | null) => uiStore.set((s) => ({ ...s, openId: id }))

export interface ConfirmReq { title: string; message: string; confirmLabel: string; danger?: boolean; resolve: (ok: boolean) => void }
export const confirmStore = createStore<ConfirmReq | null>(null)
export const confirmAsk = (r: Omit<ConfirmReq, 'resolve'>): Promise<boolean> =>
  new Promise((resolve) => confirmStore.set({ ...r, resolve: (ok) => { confirmStore.set(null); resolve(ok) } }))
