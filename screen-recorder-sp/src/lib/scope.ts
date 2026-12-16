/**
 * Per-user isolation of everything local. Storage keys and the IndexedDB name carry the signed-in user's
 * object id (`vr-<objectId>`), so two people using the same browser profile never see each other's data.
 */
let scope = 'vr-anon'
const subs = new Set<() => void>()

export const scopeName = () => scope
export const lsKey = (name: string) => `${scope}.${name}`
export const sanitizeId = (id: string) => id.toLowerCase().replace(/[^a-z0-9._@-]/g, '').slice(0, 80) || 'anon'

/** Switches every per-user store to another user. Subscribers (settings, audit, IndexedDB) reload themselves. */
export function setScope(userId: string) {
  const next = `vr-${sanitizeId(userId)}`
  if (next === scope) return
  scope = next
  subs.forEach((f) => f())
}
export const onScopeChange = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

export const lsGet = <T,>(name: string, fallback: T): T => {
  try { const raw = localStorage.getItem(lsKey(name)); return raw == null ? fallback : (JSON.parse(raw) as T) } catch { return fallback }
}
export const lsSet = (name: string, v: unknown) => { try { localStorage.setItem(lsKey(name), JSON.stringify(v)) } catch { /* blocked / full */ } }
export const lsDel = (name: string) => { try { localStorage.removeItem(lsKey(name)) } catch { /* ignore */ } }
