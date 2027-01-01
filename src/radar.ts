/**
 * Attack radar: reads the sign-in log of everybody, not of one person, and lists the addresses that behave like an attacker.
 * A decoy is a real account that nobody uses. Honest people never sign in with it, so whoever does is an attacker (or a wrong setup).
 */
import type { SignIn } from './evidence'
import { isPublicIp } from './trace'

export interface Attacker { ip: string; level: 'certain' | 'likely' | 'possible'; why: string[]; rows: SignIn[]; tried: string[]; gotIn: string[]; shared: boolean }
export const SPRAY = 5, GUESS = 10
const DAY = 864e5

export function findAttackers(rows: SignIn[], decoys: string[]): Attacker[] {
  const trap = new Set(decoys.map((d) => d.trim().toLowerCase()).filter(Boolean)), byIp = new Map<string, SignIn[]>()
  for (const r of rows) byIp.set(r.ip, [...(byIp.get(r.ip) ?? []), r])
  const out: Attacker[] = []
  for (const [ip, list] of byIp) {
    const rs = [...list].sort((a, b) => a.at.localeCompare(b.at)), failed = rs.filter((r) => !r.ok), touched = [...new Set(rs.filter((r) => trap.has(r.user)).map((r) => r.user))]
    const window = (from: SignIn) => failed.filter((r) => r.at >= from.at && Date.parse(r.at) - Date.parse(from.at) <= DAY)
    let users = 0, same = 0
    for (const f of failed) { const w = window(f), n = new Map<string, number>(); w.forEach((r) => n.set(r.user, (n.get(r.user) ?? 0) + 1)); users = Math.max(users, n.size); same = Math.max(same, ...n.values()) }
    const why = [...(touched.length ? [`Used the decoy account ${touched.join(', ')}.`] : []), ...(users >= SPRAY ? [`Tried ${users} accounts within a day without success.`] : []), ...(same >= GUESS ? [`${same} wrong tries on one account within a day.`] : [])]
    if (!why.length) continue
    // An office or home where several people sign in normally also has many wrong passwords.
    const good = new Set(rs.filter((r) => r.ok && !trap.has(r.user)).map((r) => r.user)), first = failed[0]?.at ?? rs[0]!.at, shared = good.size >= 3
    const gotIn = [...new Set(rs.filter((r) => r.ok && r.at >= first && !trap.has(r.user)).map((r) => r.user))]
    out.push({ ip, level: touched.length && !shared ? 'certain' : shared ? 'possible' : users >= SPRAY ? 'likely' : 'possible', why, rows: rs, tried: [...new Set(rs.map((r) => r.user))], gotIn, shared })
  }
  const rank = { certain: 0, likely: 1, possible: 2 }
  return out.sort((a, b) => rank[a.level] - rank[b.level] || Number(b.gotIn.length > 0) - Number(a.gotIn.length > 0) || b.tried.length - a.tried.length)
}
/** For Microsoft Entra > Conditional Access > Named locations > IP ranges > Upload. Never lists an address that several of our people use. */
export const blockList = (a: Attacker[]) => a.filter((x) => x.level !== 'possible' && !x.shared && isPublicIp(x.ip)).map((x) => `${x.ip}/${x.ip.includes(':') ? 128 : 32}`).join('\n')

/** Names a thief likes to try. They must be made as real accounts without rights. */
export const decoyIdeas = (domain: string) => ['payroll.admin', 'backup.service', 'finance.archive'].map((n) => `${n}@${domain}`)

/** Demo only. */
export function sampleRadarLog(now: number): SignIn[] {
  const s = (min: number, user: string, ip: string, location: string, ok: boolean): SignIn => ({ at: new Date(now - min * 6e4).toISOString(), user: `${user}@contoso.com`, ip, location, country: location.split(', ').pop()!, app: 'Office 365', ok, status: ok ? 'Success' : 'Failure', agent: '', requestId: '' })
  const staff = ['alex.morgan', 'priya.shah', 'sam.ortega', 'former.employee', 'invoices', 'admin']
  return [...staff.slice(0, 3).flatMap((u, i) => [s(3000 + i, u, '203.0.113.5', 'Seattle, Washington, US', true), s(2990 + i, u, '203.0.113.5', 'Seattle, Washington, US', false)]),
    ...staff.map((u, i) => s(600 - i, u, '198.51.100.7', 'Oslo, Oslo, NO', false)), s(590, 'payroll.admin', '198.51.100.7', 'Oslo, Oslo, NO', false), s(560, 'alex.morgan', '198.51.100.7', 'Oslo, Oslo, NO', true),
    ...Array.from({ length: 12 }, (_, i) => s(300 - i, 'priya.shah', '192.0.2.90', 'Lima, Lima, PE', false))]
}
