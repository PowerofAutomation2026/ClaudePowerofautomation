/** Whole-domain breach search: turns the answers of Have I Been Pwned into the same hits as a single check. */
import type { LeakHit } from './types'

type AliasMap = Record<string, unknown>
const names = (x: unknown) => (Array.isArray(x) ? x.map(String) : [])
/** `breached` = { "john": ["Adobe"] } for john@domain; `malware` = { "john": ["site.com"] }, the sites whose login was stolen. */
export function domainHits(domain: string, breached: AliasMap, catalog: any[], malware: AliasMap = {}): LeakHit[] {
  const info = new Map(catalog.map((b) => [String(b?.Name ?? '').toLowerCase(), b]))
  const mail = (alias: string) => `${alias}@${domain}`.toLowerCase()
  const out = Object.entries(breached).flatMap(([alias, list]) => names(list).map((n): LeakHit => {
    const b = info.get(n.toLowerCase())
    // A breach without details is kept and treated as "passwords possible", never dropped.
    return { email: mail(alias), source: String(b?.Title || n), date: /^\d{4}-\d{2}-\d{2}/.exec(String(b?.BreachDate ?? ''))?.[0], exposed: Array.isArray(b?.DataClasses) ? b.DataClasses.map(String) : ['Passwords (not confirmed)'], malware: !!b?.IsMalware || !!b?.IsStealerLog }
  }))
  for (const [alias, sites] of Object.entries(malware)) {
    const s = names(sites)
    if (s.length) out.push({ email: mail(alias), source: `Malware logs, login stolen for ${s.slice(0, 5).join(', ')}${s.length > 5 ? ` and ${s.length - 5} more` : ''}`, exposed: ['Passwords'], malware: true })
  }
  return out
}
export const byAddress = (hits: LeakHit[]) => { const m = new Map<string, LeakHit[]>(); hits.forEach((h) => m.set(h.email, [...(m.get(h.email) ?? []), h])); return [...m.entries()].map(([email, list]) => ({ email, hits: list })) }
