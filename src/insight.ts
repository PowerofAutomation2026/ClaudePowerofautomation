/** Fire drill, thief timeline and manager brief: pure logic, free of React so it can be tested. */
import type { ItemState } from './blast'
import { atRisk, changedSince } from './blast'
import type { SignIn } from './evidence'
import { esc } from './evidence'
import type { Asset, LeakHit, Person } from './types'

// ---------- fire drill: what would break if this login leaked today ----------
export interface DrillRow { email: string; name: string; flows: string[]; agents: number; apps: number; conns: number | null; partial: boolean; error?: string }
export const drillRow = (p: Person, assets: Asset[], conns: number | null, partial: boolean): DrillRow => ({
  email: p.email.toLowerCase(), name: p.name, flows: atRisk(assets, {}).map((a) => a.name), agents: assets.filter((a) => a.kind === 'agent').length, apps: assets.filter((a) => a.kind === 'app').length, conns, partial,
})
/** Most running flows first, then agents, then connections. People who could not be read go last, never shown as "nothing to lose". */
export const rankDrill = (rows: DrillRow[]) => [...rows].sort((a, b) => Number(!!a.error) - Number(!!b.error) || b.flows.length - a.flows.length || b.agents - a.agents || (b.conns ?? 0) - (a.conns ?? 0) || a.email.localeCompare(b.email))

export interface DrillMemory { [email: string]: { at: string; flows: number } }
/** Partial or failed readings are not remembered: they would look like an improvement next time. */
export const rememberDrill = (old: DrillMemory, rows: DrillRow[], at: string): DrillMemory => ({ ...old, ...Object.fromEntries(rows.filter((r) => !r.error && !r.partial).map((r) => [r.email, { at, flows: r.flows.length }])) })
export function drillTrend(r: DrillRow, old: DrillMemory): string {
  const o = old[r.email]
  if (!o || r.error || r.partial) return ''
  const d = r.flows.length - o.flows
  return `${d === 0 ? 'Same as' : d < 0 ? `${-d} fewer than` : `${d} more than`} the drill on ${o.at.slice(0, 10)}`
}

// ---------- thief timeline: items changed shortly after an unknown sign-in ----------
export interface ThiefChange { asset: Asset; at: string; signIn: SignIn; minutes: number }
/** Only the LAST change of each item is known, so an earlier edit can be hidden. Timing is a lead, not proof. */
export function thiefChanges(assets: Asset[], signIns: SignIn[], hours = 2): ThiefChange[] {
  const ok = signIns.filter((s) => s.ok).sort((a, b) => b.at.localeCompare(a.at))
  return assets.flatMap((asset) => {
    const t = Date.parse(asset.modifiedTime ?? '')
    const signIn = Number.isNaN(t) ? undefined : ok.find((s) => Date.parse(s.at) <= t && t - Date.parse(s.at) <= hours * 36e5)
    return signIn ? [{ asset, at: new Date(t).toISOString(), signIn, minutes: Math.round((t - Date.parse(signIn.at)) / 6e4) }] : []
  }).sort((a, b) => a.at.localeCompare(b.at))
}

/** Demo only: a log in the Entra export layout. A guessed password, one unknown sign-in before an item changed, and quiet after the lock. */
export function sampleSignIns(person: Person, assets: Asset[], leakDate: string, lock: string): string {
  const hit = assets.filter((a) => a.kind === 'flow' && changedSince(a, leakDate)).map((a) => Date.parse(a.modifiedTime!)).sort()[0] ?? Date.now()
  const line = (ms: number, place: string, ok: boolean, device: string, session: string) => `"${new Date(ms).toISOString()}",${person.email},${place},Power Automate,${ok ? 'Success' : 'Failure'},Browser,Single-factor authentication,,"${device}",${session}`
  const row = (ms: number, home: boolean, ok: boolean) => home ? line(ms, '203.0.113.5,"Seattle, Washington, US"', ok, 'Sample Office Browser 1 (work laptop)', 's-home') : line(ms, '198.51.100.7,"Oslo, Oslo, NO"', ok, 'Sample Odd Browser 9 (old tablet)', ok ? 's-odd' : '')
  const before = (Date.parse(leakDate) || hit) - 5 * 864e5
  return ['"Date (UTC)",Username,"IP address",Location,Application,Status,"Client app","Authentication requirement","Multifactor authentication result","User agent","Session ID"', row(before, true, true),
    ...Array.from({ length: 12 }, (_, i) => row(hit - (60 - i) * 6e4, false, false)), row(hit - 38 * 6e4, false, true), line(hit - 75 * 6e4, '192.0.2.44,"Porto, Porto, PT"', false, 'Sample Odd Browser 9 (old tablet)', 's-odd'), row(hit + 9 * 36e5, true, true), ...(lock ? [row(Date.parse(lock) + 2 * 36e5, true, true)] : [])].join('\n')
}

// ---------- manager brief: one page in plain words ----------
export interface BriefInput { person: Person; hits: LeakHit[]; leakDate: string; assets: Asset[]; st: Record<string, ItemState>; locked: boolean; blocked: boolean; reconnected: boolean; notes: number; demo: boolean; now?: string }
export function briefHtml(b: BriefInput): string {
  const risky = atRisk(b.assets, b.st), on = (f: (s: ItemState) => boolean | undefined) => b.assets.filter((a) => f(b.st[a.key] ?? {}))
  const odd = b.assets.filter((a) => changedSince(a, b.leakDate) && !b.st[a.key]?.paused)
  const list = (x: Asset[]) => `<ul>${x.slice(0, 15).map((a) => `<li>${esc(a.name)} <small>(${a.kind}, ${esc(a.envName)})</small></li>`).join('')}${x.length > 15 ? `<li>and ${x.length - 15} more</li>` : ''}</ul>`
  const paused = on((s) => s.paused), handed = on((s) => s.handed)
  const did = [paused.length && `${paused.length} item(s) are paused or quarantined.`, handed.length && `${handed.length} item(s) have a new owner.`, b.blocked && 'A block on new sign-ins was sent. Check it in Microsoft Entra.', b.locked && 'Ending all open sessions was requested. Open access can last about 1 more hour.'].filter(Boolean) as string[]
  const old = b.reconnected ? [] : handed.filter((a) => a.kind === 'flow' && a.state === 'Started' && !b.st[a.key]?.paused)
  const next = [!b.locked && 'Lock the login.', risky.length && `Move or accept a stop of ${risky.length} running flow(s).`, old.length && `The new owner must sign in to the connections of ${old.length} moved flow(s).`, odd.length && `Review ${odd.length} item(s) changed after the leak.`, 'Reset the password and check the sign-in methods.', 'Ask your privacy contact if this must be reported. In the EU and UK the limit can be 72 hours.'].filter(Boolean) as string[]
  const ul = (x: string[]) => `<ul>${x.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Leaked login: manager brief</title><style>body{font:16px/1.55 Segoe UI,Arial,sans-serif;max-width:720px;margin:36px auto;padding:0 18px;color:#111;background:#fff}h1{font-size:26px}h2{font-size:18px;margin:26px 0 4px}small{color:#555}.n{border:2px solid #a33;padding:10px}ul{margin:4px 0;padding-left:22px}</style>
<h1>Leaked login: ${esc(b.person.name)}</h1>${b.demo ? '<p class="n"><b>DEMO DATA. This did not happen.</b></p>' : ''}
<p><small>Written ${esc((b.now ?? new Date().toISOString()).slice(0, 16).replace('T', ' '))} UTC</small></p>
<h2>What happened</h2><p>The login of ${esc(b.person.email)} appears in: ${esc([...new Set(b.hits.map((h) => h.source))].join(', ') || 'a reported leak')}${b.leakDate ? ` (${esc(b.leakDate)})` : ''}. This does not prove that someone used it.</p>
<h2>What could stop</h2>${risky.length ? `<p>${risky.length} automatic process(es) still run on this login and may stop when it is locked:</p>${list(risky)}` : old.length ? '' : '<p>No running process that we know of still depends on this login.</p>'}${old.length ? `<p>${old.length} moved process(es) still use the old connections and may stop until the new owner signs in to their own:</p>${list(old)}` : ''}
<h2>What looks unusual</h2>${odd.length ? `<p>Changed on or after the leak date. It may be normal work, so ask ${esc(b.person.name)}:</p>${list(odd)}` : `<p>${b.leakDate ? 'No open item changed after the leak date.' : 'The leak date is not known, so changes could not be compared.'}</p>`}
<h2>What we did</h2>${did.length ? ul(did) : '<p>Nothing has been changed yet.</p>'}
<h2>What is next</h2>${ul(next)}
<h2>What we do not know</h2>${ul(['If the stolen login was used, until the sign-in log is checked.', b.notes ? `Part of the scan had notes (${b.notes}), so the list may not be complete.` : 'Anything outside the Power Platform environments that were scanned.'])}</html>`
}
