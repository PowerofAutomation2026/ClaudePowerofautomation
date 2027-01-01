/** Blast Map logic, free of React so it can be tested: reading leak lists, judging a hit, working out what is at risk. */
import type { Asset, ConnectionInfo, LeakHit, Person } from './types'

const EMAIL = /[a-z0-9._%+'-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/i
const DATE = /^\d{4}-\d{2}-\d{2}$/
const realDate = (s: string) => DATE.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s

export interface ParsedLine { email: string; source?: string; date?: string }
export interface ParsedLeaks { rows: ParsedLine[]; badLines: number; stripped: number }

/**
 * Accepts one email per line, or "email, source, YYYY-MM-DD".
 * Leak lists are often "email:password": anything that is not the documented format is dropped and never kept.
 */
export function parseLeaks(text: string): ParsedLeaks {
  const rows = new Map<string, ParsedLine>()
  let badLines = 0, stripped = 0
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const m = EMAIL.exec(line)
    if (!m) { badLines++; continue }
    const cells = line.split(',').map((c) => c.trim())
    const row: ParsedLine = { email: m[0].toLowerCase() }
    if (cells.length === 3 && cells[0]!.toLowerCase() === row.email && realDate(cells[2]!)) { row.source = cells[1]!.slice(0, 80); row.date = cells[2] }
    else {
      // "a@x.com; b@x.com" is a plain list of addresses; any other leftover text may be a password
      const all = line.match(new RegExp(EMAIL.source, 'gi')) ?? []
      if (line.replace(new RegExp(EMAIL.source, 'gi'), '').replace(/[\s,;<>"]/g, '')) stripped++
      else all.slice(1).forEach((e) => { const k = e.toLowerCase(); if (!rows.has(k)) rows.set(k, { email: k }) })
    }
    const old = rows.get(row.email)
    if (!old || (row.date ?? '') > (old.date ?? '')) rows.set(row.email, row)
  }
  return { rows: [...rows.values()], badLines, stripped }
}
export const leaksToText = (rows: ParsedLine[]) => rows.map((r) => (r.date ? `${r.email}, ${r.source ?? ''}, ${r.date}` : r.email)).join('\n')

export type Level = 'high' | 'check' | 'low'
const days = (iso: string, now: number) => (now - Date.parse(iso)) / 864e5

/** How urgent one hit is. It never says "safe": a breach list cannot prove that. */
export function judge(h: LeakHit, now = Date.now()): { level: Level; why: string } {
  if (h.malware) return { level: 'high', why: 'Comes from password-stealing malware, so the device and its saved logins may be stolen too.' }
  if (h.manual) return { level: 'high', why: 'You reported this login as leaked.' }
  const pw = h.exposed.some((x) => /password/i.test(x))
  if (!pw) return { level: 'low', why: 'No password in this breach. Expect phishing emails.' }
  if (h.date && days(h.date, now) <= 180) return { level: 'high', why: 'Passwords were exposed in the last 6 months.' }
  return { level: 'check', why: h.date ? 'Older breach with passwords. A risk only if the same password is still used at work.' : 'Passwords were exposed, date unknown. Check if the password changed since.' }
}
const RANK: Record<Level, number> = { high: 0, check: 1, low: 2 }
export const worst = (hits: LeakHit[]): Level => hits.map((h) => judge(h).level).sort((a, b) => RANK[a] - RANK[b])[0] ?? 'low'
export const latestDate = (hits: LeakHit[]) => hits.map((h) => h.date ?? '').sort().pop() ?? ''

/** Items touched on or after the leak date: made by the owner or by whoever has the login. */
export const changedSince = (a: Asset, leakDate: string) => !!leakDate && !!a.modifiedTime && Date.parse(a.modifiedTime) >= Date.parse(leakDate)

export interface ItemState { paused?: boolean; handed?: boolean; unconfirmed?: boolean; err?: string }
/** Flows that are running on this login right now and may stop when its sessions are revoked. */
export const atRisk = (assets: Asset[], st: Record<string, ItemState>) => assets.filter((a) => a.kind === 'flow' && a.state === 'Started' && !st[a.key]?.paused && !st[a.key]?.handed)

export type LockGate = { ok: true } | { ok: false; why: string }
/** Guard for the real lock step. The signed-in admin can never lock their own account. */
export function lockGate(p: { person: Person; me: Person | null; dry: boolean; emergency: boolean; risky: number; handed: number; reconnected: boolean; accept: boolean }): LockGate {
  if (p.dry) return { ok: true }
  if (p.me && p.me.id.toLowerCase() === p.person.id.toLowerCase()) return { ok: false, why: 'This is your own account. Ask another admin to lock it, or you lose access to this app.' }
  if (p.accept) return { ok: true }
  if (p.emergency) return { ok: false, why: 'Tick the box to confirm.' }
  if (p.risky) return { ok: false, why: `${p.risky} running flow(s) still use this login and may stop.` }
  if (p.handed && !p.reconnected) return { ok: false, why: 'Moved flows still use the old connections until the new owner reconnects them.' }
  if (p.handed) return { ok: true }
  return { ok: false, why: 'Tick the box to confirm.' }
}

/** What kind of agent this is, in the words Copilot Studio uses. */
export function agentLabel(a: Asset): string {
  if (a.category === 'bedrock') return a.meta?.service ?? 'Amazon Bedrock'
  if (a.category === 'agentbuilder') return 'Agent Builder'
  const m = a.meta ?? {}
  const g = (k: string) => m[k] ?? Object.entries(m).find(([x]) => x.toLowerCase() === k.toLowerCase())?.[1] ?? ''
  if (m.flavor === 'GitHub Copilot' || /github|cli|copilot/i.test(g('harness'))) return `Copilot Studio (${m.flavor ?? g('harness')} harness)`
  return 'Copilot Studio (classic)'
}
/** Classic = built in Copilot Studio on the standard harness. These are the agents Microsoft documents quarantine for. */
export const isClassic = (a: Asset) => a.kind === 'agent' && agentLabel(a) === 'Copilot Studio (classic)'
export const startsQuarantined = (a: Asset) => isClassic(a) && Object.entries(a.meta ?? {}).some(([k, v]) => k.toLowerCase() === 'isquarantined' && v.toLowerCase() === 'true')

export interface ContainEntry { at: string; demo: boolean; dryRun: boolean; person: string; action: string; target: string; status: 'done' | 'unconfirmed' | 'failed' | 'dry'; detail: string }
export const logRows = (l: ContainEntry[]) => l.map((x) => ({ When: x.at, Data: x.demo ? 'demo' : 'live', DryRun: x.dryRun, Person: x.person, Action: x.action, Target: x.target, Status: x.status, Detail: x.detail }))

/** Connections grouped by connector, biggest first. */
export function connectorCounts(c: ConnectionInfo[]) {
  const m = new Map<string, number>()
  c.forEach((x) => m.set(x.connector, (m.get(x.connector) ?? 0) + 1))
  return [...m.entries()].sort((a, b) => b[1] - a[1])
}
