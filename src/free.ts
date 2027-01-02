/** Free checks without a key (connector/free-checks.csx). Pure logic, so it can be tested. Rule: only a clear answer counts, everything else is "not checked". */
import { readDns } from './brand'
import type { Site } from './brand'
import type { LeakHit } from './types'

/** The free breach service allows 25 questions an hour for one network, and a connector shares its network with other companies. */
export const FREE_MAX = 10
export const FREE_GAP_MS = 1500
export const FREE_SOURCE = 'XposedOrNot'

/** The service gave no clear answer. `rate` = its hourly limit was reached, so asking again right now is useless. */
export class NotChecked extends Error {
  rate: boolean
  waitSeconds?: number
  constructor(message: string, rate = false, waitSeconds?: number) { super(message); this.name = 'NotChecked'; this.rate = rate; this.waitSeconds = waitSeconds }
}
/* eslint-disable @typescript-eslint/no-explicit-any */
function sure(d: any, what: string): any {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new NotChecked(`The ${what} sent an answer this app cannot read.`)
  if (d.checked !== true) {
    const wait = typeof d.retry_after_seconds === 'number' && d.retry_after_seconds >= 0 ? d.retry_after_seconds : undefined
    throw new NotChecked(typeof d.message === 'string' && d.message ? d.message.slice(0, 200) : `The ${what} gave no clear answer.`, d.reason === 'rate_limit', wait)
  }
  return d
}
const day = (x: unknown) => /^\d{4}-\d{2}-\d{2}/.exec(String(x ?? ''))?.[0]

/** Breaches of one address. An empty list is returned only when the service clearly said "not found". */
export function readFreeBreaches(email: string, d: any): LeakHit[] {
  const a = sure(d, 'free breach service')
  if (!Array.isArray(a.breaches) || String(a.email ?? '').toLowerCase() !== email.toLowerCase() || a.found !== a.breaches.length) throw new NotChecked('The free breach service sent an answer this app cannot read.')
  return a.breaches.map((b: any): LeakHit => {
    if (!b || typeof b.name !== 'string' || !b.name) throw new NotChecked('The free breach service sent an answer this app cannot read.')
    // No list of leaked data = not known. That is treated as "a password is possible", never as "no password".
    return { email: email.toLowerCase(), source: b.name, date: day(b.date), exposed: Array.isArray(b.exposed) && b.exposed.length ? b.exposed.map(String) : ['Passwords (not confirmed)'] }
  })
}

export interface DomainStats { domain: string; staff: number; customers?: number; others?: number; lastStaff?: string; lastCustomer?: string }
/** Counts of computers in malware logs. It is never a list of addresses. */
export function readFreeDomain(domain: string, d: any): DomainStats {
  const a = sure(d, 'malware-log service'), n = (x: unknown) => (Number.isInteger(x) && (x as number) >= 0 ? (x as number) : undefined)
  if (n(a.employees) === undefined || String(a.domain ?? '').toLowerCase() !== domain.toLowerCase()) throw new NotChecked('The malware-log service sent an answer this app cannot read.')
  return { domain: domain.toLowerCase(), staff: a.employees, customers: n(a.users), others: n(a.third_parties), lastStaff: day(a.last_employee), lastCustomer: day(a.last_user) }
}
export const statsText = (s: DomainStats) =>
  `Malware logs for ${s.domain}: ${s.staff} staff computer(s) with stolen logins${s.lastStaff ? `, the latest on ${s.lastStaff}` : ''}.${s.customers !== undefined ? ` ${s.customers} customer computer(s) with a saved login for your sites.` : ''}`

/** One row for every name that was asked. A name without a usable answer is "unknown", never "free". */
export function readFreeDns(names: string[], d: any): Site[] {
  let rows: any[] = []
  try { const a = sure(d, 'name lookup'); if (Array.isArray(a.results)) rows = a.results } catch { /* every name stays unknown */ }
  const by = new Map(rows.filter((r) => r && typeof r.name === 'string').map((r) => [r.name.toLowerCase(), r]))
  return names.map((name) => { const r = by.get(name.toLowerCase()); return readDns(name, r?.ns ?? null, r?.mx ?? null) })
}

/** How many addresses one free run checks, and how many must wait. */
export const planFree = (total: number) => ({ now: Math.min(total, FREE_MAX), later: Math.max(0, total - FREE_MAX) })
export const waitText = (seconds?: number) => (seconds && seconds > 90 ? `about ${Math.ceil(seconds / 60)} minutes` : seconds ? 'a minute' : 'an hour')
