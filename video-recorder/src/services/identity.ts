/**
 * Who is signed in. Everything the app stores or shows is scoped to this person: the OneDrive connection is
 * their own, and local storage / IndexedDB / audit entries are keyed by their Entra object id.
 */
import { getContext } from '@microsoft/power-apps/app'
import { setAuditUser } from '../lib/audit'
import { devUser, fakeCloud } from '../lib/dev'
import { log } from '../lib/oplog'
import { setScope } from '../lib/scope'
import { settingsStore } from '../lib/settings'
import { createStore } from '../lib/store'
import type { Owner } from '../types'
import { bound, call, hasConnectors } from './connector'
import { setFakeUser } from './fakecloud'

export interface User { id: string; upn: string; name: string; photo: string; source: string; resolved: boolean }
export const userStore = createStore<User>({ id: '', upn: '', name: '', photo: '', source: '', resolved: false })
const inFrame = (() => { try { return window !== window.top } catch { return true } })()
const errText = (e: unknown) => String((e as Error)?.message ?? e)

/* eslint-disable @typescript-eslint/no-explicit-any */
async function lookup(): Promise<Omit<User, 'photo' | 'resolved'>> {
  if (import.meta.env.DEV && devUser) {
    const id = devUser.toLowerCase().replace(/[^a-z0-9-]/g, '') || 'dev'
    return { id, upn: `${id}@contoso.example`, name: id.charAt(0).toUpperCase() + id.slice(1), source: 'dev user switcher' }
  }
  let id = '', upn = '', name = '', source = ''
  if (hasConnectors || inFrame) {
    try {
      const ctx = await Promise.race([getContext(), new Promise<null>((r) => setTimeout(() => r(null), 6000))])
      const u: any = ctx?.user
      if (u) { id = String(u.objectId ?? ''); upn = String(u.userPrincipalName ?? ''); name = String(u.fullName ?? ''); if (id || upn) source = 'Power Apps context' }
    } catch (e) { log(`identity: getContext failed - ${errText(e)}`) }
  }
  if ((!id || !name) && hasConnectors && bound('myProfile')) {
    try {
      const p: any = await call(bound('myProfile')!, { timeoutMs: 15_000 })
      id = id || String(p?.id ?? p?.Id ?? '')
      upn = upn || String(p?.userPrincipalName ?? p?.UserPrincipalName ?? p?.mail ?? p?.Mail ?? '')
      name = name || String(p?.displayName ?? p?.DisplayName ?? '')
      if (id || upn) source = source ? `${source} + Office 365 Users` : 'Office 365 Users'
    } catch (e) { log(`identity: MyProfile failed - ${errText(e)}`) }
  }
  if (!id && upn) id = upn                                   // still a stable per-user key
  if (!id) return { id: 'local', upn: '', name: '', source: hasConnectors ? 'not resolved' : 'local mode' }
  return { id, upn, name: name || upn, source }
}

/** Switches the whole app to this user: storage scope, audit stamping, in-memory identity. */
export function applyUser(u: Omit<User, 'photo' | 'resolved'>) {
  setScope(u.id)
  setAuditUser(u.id === 'local' ? '' : u.id, u.upn || u.name || settingsStore.get().displayName || 'Me')
  if (import.meta.env.DEV && fakeCloud) setFakeUser(u.id)
  userStore.set({ ...u, photo: '', resolved: true })
  log(`identity: ${u.name || '(no name)'} <${u.upn || '-'}> id=${u.id} via ${u.source}`)
}

export async function resolveUser(): Promise<User> {
  if (import.meta.env.DEV && fakeCloud) setFakeUser(devUser ?? 'dev')
  applyUser(await lookup())
  void loadPhoto()
  return userStore.get()
}

async function loadPhoto() {
  const op = hasConnectors ? bound('userPhoto') : null
  const u = userStore.get()
  if (!op || !u.id || u.id === 'local') return
  try {
    const d: any = await call(op, { path: [u.id], query: { userId: u.id }, timeoutMs: 15_000 })
    let b64 = ''
    if (typeof d === 'string') b64 = d.startsWith('data:') ? d.slice(d.indexOf(',') + 1) : d
    else if (d instanceof Uint8Array) { let s = ''; d.forEach((c) => { s += String.fromCharCode(c) }); b64 = btoa(s) }
    else if (typeof d?.$content === 'string') b64 = d.$content
    if (b64.length > 100 && userStore.get().id === u.id) {
      if (!/^[A-Za-z0-9+/=\s]+$/.test(b64.slice(0, 200))) b64 = btoa(b64)          // "binary string" form
      userStore.set((x) => ({ ...x, photo: `data:image/jpeg;base64,${b64.replace(/\s+/g, '')}` }))
    }
  } catch (e) { log(`identity: no profile photo - ${errText(e).slice(0, 120)}`) }
}

export const displayUser = (): Owner => {
  const u = userStore.get()
  return { name: u.name || settingsStore.get().displayName.trim() || 'Me', email: u.upn }
}
export const currentUserId = () => userStore.get().id
