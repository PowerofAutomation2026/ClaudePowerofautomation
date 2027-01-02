/**
 * Trace: where unknown sign-ins came from, whether that address is hidden (VPN, Tor, proxy, rented server), and whether the same
 * visitor ever showed up without it. Works from the company's own sign-in log plus public facts about an address.
 * It ends at a network, never at a person: only the police can ask the network owner who used it.
 */
import type { SignIn } from './evidence'
import { esc } from './evidence'
import { LAND, MIDDLE } from './world'

export interface IpFacts { ip: string; hidden: 'vpn' | 'tor' | 'proxy' | 'server' | 'no' | 'unknown'; service?: string; owner?: string; abuse?: string; place?: string; mobile?: boolean; lat?: number; lon?: number }

/** Addresses of private networks say nothing about a place and are never sent out. */
export const isPublicIp = (ip: string) => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip)
  ? ip.split('.').every((x) => +x < 256) && !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])|2[2-5]\d)\./.test(ip)
  : /^[0-9a-f:]+$/i.test(ip) && ip.includes(':') && !/^(::1?$|f[cd]|fe[89ab])/i.test(ip)

const text = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim() : undefined), num = (x: unknown) => (x !== null && x !== '' && Number.isFinite(Number(x)) ? Number(x) : undefined)
export function readFacts(ip: string, d: any): IpFacts {
  if (!d || typeof d !== 'object' || d.error) throw new Error(`The address service gave no usable answer for ${ip}${d?.error ? `: ${String(d.error).slice(0, 120)}` : ''}.`)
  const flags = [d.is_vpn, d.is_tor, d.is_proxy, d.is_datacenter]
  const hidden = d.is_tor === true ? 'tor' : d.is_vpn === true ? 'vpn' : d.is_proxy === true ? 'proxy' : d.is_datacenter === true ? 'server'
    : flags.every((x) => x === false) ? 'no' : 'unknown'   // without a key the service leaves the flags out: that is not "no VPN"
  return { ip, hidden, service: text(d.vpn?.service), owner: text(d.company?.name) ?? text(d.asn?.org) ?? text(d.datacenter?.datacenter), abuse: text(d.abuse?.email), place: [text(d.location?.city), text(d.location?.country)].filter(Boolean).join(', ') || undefined, mobile: d.is_mobile === true, lat: num(d.location?.latitude), lon: num(d.location?.longitude) }
}
export const isHidden = (f?: IpFacts) => !!f && ['vpn', 'tor', 'proxy', 'server'].includes(f.hidden)
export function verdict(f?: IpFacts): string {
  if (!f || f.hidden === 'unknown') return 'Not checked for VPN.'
  const by = f.service ? ` (${f.service})` : ''
  if (f.hidden === 'tor') return 'HIDDEN by the Tor network. The place on the map is not where the person is.'
  if (f.hidden === 'vpn') return `HIDDEN by a VPN${by}. The place on the map is the VPN's, not the person's.`
  if (f.hidden === 'proxy') return 'HIDDEN by a proxy. The place on the map is the proxy\'s, not the person\'s.'
  if (f.hidden === 'server') return 'A rented server, often used to hide. The place on the map is the server\'s.'
  return `No VPN found${f.mobile ? ' (mobile network)' : ''}. A good lead for the police, but it can also be another victim's device.`
}

// ---------- did the same visitor ever come without the VPN? ----------
export interface Lead { ip: string; rows: SignIn[]; why: string; sure: 'strong' | 'possible' }
const norm = (s?: string) => (s ?? '').trim().toLowerCase()
/**
 * Other addresses in the same log that share a session or an unusual device text with the unknown sign-ins.
 * An address that is already marked unknown counts too, when it has no VPN and is linked to one that is hidden.
 * Anything the staff member also used before the leak is left out, so the victim is not taken for the thief.
 */
export function findLeads(all: SignIn[], person: string, unknown: Set<string>, leakDate: string, facts: Record<string, IpFacts> = {}): Lead[] {
  if (!unknown.size) return []
  const me = norm(person), bad = all.filter((r) => unknown.has(r.ip) && (r.user === me || r.ok === false))
  const normal = all.filter((r) => !unknown.has(r.ip) && r.ok && r.at < leakDate)
  const homeIps = new Set(normal.map((r) => r.ip)), homeAgents = new Set(normal.map((r) => norm(r.agent))), homeSessions = new Set(all.filter((r) => homeIps.has(r.ip)).map((r) => norm(r.session)))
  const hiddenBad = bad.filter((r) => isHidden(facts[r.ip])), openUnknown = (ip: string) => unknown.has(ip) && facts[ip]?.hidden === 'no'
  const clues = (rows: SignIn[]) => ({
    sessions: new Set(rows.map((r) => norm(r.session)).filter((x) => x && !homeSessions.has(x))),
    // Without earlier sign-ins nobody knows which device is normal, so the device clue is not used then.
    agents: new Set(normal.length ? rows.map((r) => norm(r.agent)).filter((x) => x.length > 20 && !homeAgents.has(x)) : []),
  })
  const fromAll = clues(bad), fromHidden = clues(hiddenBad)
  const m = new Map<string, Lead>()
  for (const r of all) {
    if ((unknown.has(r.ip) && !openUnknown(r.ip)) || homeIps.has(r.ip) || isHidden(facts[r.ip]) || !isPublicIp(r.ip)) continue
    const c = unknown.has(r.ip) ? fromHidden : fromAll, bySession = c.sessions.has(norm(r.session)), byAgent = c.agents.has(norm(r.agent))
    if (!bySession && !byAgent) continue
    const old = m.get(r.ip), sure = bySession || old?.sure === 'strong' ? 'strong' : 'possible'
    m.set(r.ip, { ip: r.ip, rows: [...(old?.rows ?? []), r], sure, why: sure === 'strong' ? 'Same session as the unknown sign-in.' : 'Same unusual device text as the unknown sign-in. Other people can have it too.' })
  }
  return [...m.values()].sort((a, b) => Number(b.sure === 'strong') - Number(a.sure === 'strong') || b.rows.length - a.rows.length)
}

// ---------- map ----------
export interface Pin { n: string; ip: string; lat: number; lon: number; exact: boolean; kind: 'normal' | 'hidden' | 'open' | 'unknown' | 'lead'; label: string }
export function placeOf(rows: SignIn[], f?: IpFacts): { lat: number; lon: number; exact: boolean } | null {
  if (f?.lat !== undefined && f.lon !== undefined) return { lat: f.lat, lon: f.lon, exact: true }
  const r = rows.find((x) => x.lat !== undefined && x.lon !== undefined && (x.lat !== 0 || x.lon !== 0))
  if (r) return { lat: r.lat!, lon: r.lon!, exact: true }
  const c = rows.map((x) => MIDDLE[x.country]).find(Boolean)
  return c ? { lat: c[0], lon: c[1], exact: false } : null
}
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = Math.PI / 180, h = Math.sin((b.lat - a.lat) * R / 2) ** 2 + Math.cos(a.lat * R) * Math.cos(b.lat * R) * Math.sin((b.lon - a.lon) * R / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)))
}
/** Two working sign-ins too far apart to travel: somebody else is using the login, or a VPN is on. */
export function impossibleTrips(rows: SignIn[], facts: Record<string, IpFacts> = {}): { from: SignIn; to: SignIn; km: number; minutes: number }[] {
  const ok = rows.filter((r) => r.ok).sort((a, b) => a.at.localeCompare(b.at)), out = []
  for (let i = 1; i < ok.length; i++) {
    const from = ok[i - 1]!, to = ok[i]!, a = placeOf([from], facts[from.ip]), b = placeOf([to], facts[to.ip])
    if (!a || !b || (from.country === to.country && !(a.exact && b.exact))) continue
    const km = Math.round(distanceKm(a, b)), minutes = Math.round((Date.parse(to.at) - Date.parse(from.at)) / 6e4)
    if (km > 500 && km / Math.max(minutes / 60, 0.1) > 1000) out.push({ from, to, km, minutes })
  }
  return out
}
export const COLORS: Record<Pin['kind'], [string, string]> = { normal: ['#2fae7a', 'Normal place'], hidden: ['#9a6bff', 'Hidden by VPN, Tor, proxy or server'], open: ['#ff5d5d', 'Unknown, no VPN found'], unknown: ['#f2a73b', 'Unknown, not checked for VPN'], lead: ['#ff5d5d', 'Possible slip without VPN'] }
/** An offline picture: no map service sees which address is looked at. */
export function mapSvg(pins: Pin[], dark: boolean): string {
  const xy = pins.map((p) => ({ x: (p.lon + 180) / 0.36, y: Math.min(392, Math.max(8, (84 - p.lat) / 0.36)) }))
  xy.forEach((p, i) => { for (let t = 0; t < 12 && xy.slice(0, i).some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 17); t++) { p.x += 18; if (p.x > 985) { p.x -= 60; p.y += 18 } } })
  const home = xy[pins.findIndex((p) => p.kind === 'normal')], ink = dark ? '#dfe3f5' : '#222'
  const line = home ? xy.map((p, i) => (pins[i]!.kind === 'normal' ? '' : `<path d="M${home.x.toFixed(0)} ${home.y.toFixed(0)}Q${((home.x + p.x) / 2).toFixed(0)} ${(Math.min(home.y, p.y) - 45).toFixed(0)} ${p.x.toFixed(0)} ${p.y.toFixed(0)}" fill="none" stroke="${COLORS[pins[i]!.kind][0]}" stroke-width="1.6" stroke-dasharray="5 4" opacity=".8"/>`)).join('') : ''
  const dots = pins.map((p, i) => `<g><title>${esc(`${p.n}. ${p.ip}, ${p.label}`)}</title>${p.exact ? '' : `<circle cx="${xy[i]!.x.toFixed(1)}" cy="${xy[i]!.y.toFixed(1)}" r="17" fill="${COLORS[p.kind][0]}" opacity=".22"/>`}<circle cx="${xy[i]!.x.toFixed(1)}" cy="${xy[i]!.y.toFixed(1)}" r="9" fill="${COLORS[p.kind][0]}" stroke="${p.kind === 'lead' ? ink : '#fff'}" stroke-width="${p.kind === 'lead' ? 3 : 1.5}"/><text x="${xy[i]!.x.toFixed(1)}" y="${(xy[i]!.y + 3.8).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" font-family="Segoe UI,Arial,sans-serif" fill="#111">${esc(p.n)}</text></g>`).join('')
  return `<svg viewBox="0 0 1000 400" role="img" aria-label="World map with ${pins.length} sign-in place(s). The list below has the same information." xmlns="http://www.w3.org/2000/svg" style="width:100%;height:auto;display:block;background:${dark ? '#0b0f1e' : '#eef3f8'};border-radius:10px"><path d="${LAND}" fill="${dark ? '#2a3152' : '#c9d3de'}"/>${line}${dots}</svg>`
}

/** A request the company sends, or gives to the police, so the network owner does not delete the logs. */
export function keepLogsLetter(p: { company: string; contact: string; demo: boolean }, f: IpFacts, rows: SignIn[]): string {
  return `${p.demo ? 'DEMO DATA. DO NOT SEND.\n\n' : ''}To: ${f.owner ?? 'the network owner'}${f.abuse ? ` <${f.abuse}>` : ''}
Subject: Please keep logs for ${f.ip}: unauthorised access to a company account

Hello,

Somebody used the address ${f.ip}, which public records list under your network, to reach an account of ${p.company || '[COMPANY]'} without permission.

Times (UTC):
${[...rows].sort((a, b) => a.at.localeCompare(b.at)).slice(0, 50).map((r) => `- ${r.at}  ${r.ok ? 'sign-in worked' : 'sign-in failed'}`).join('\n')}

Please keep the connection and customer records for this address and these times, so that they are not deleted before the police ask for them. We are not asking you to send us personal data.
Police report number: [ADD WHEN YOU HAVE IT]

Contact: ${p.contact || '[NAME, PHONE, EMAIL]'}
`
}

/** Demo only: what the address service would say about the sample log. */
export const sampleFacts = (ip: string): IpFacts => ip === '198.51.100.7' ? { ip, hidden: 'vpn', service: 'Sample VPN', owner: 'Sample Hosting AS', abuse: 'abuse@hosting.example', place: 'Oslo, Norway', lat: 59.9, lon: 10.75 }
  : ip === '192.0.2.44' ? { ip, hidden: 'no', owner: 'Sample Home Internet', abuse: 'abuse@isp.example', place: 'Porto, Portugal', lat: 41.15, lon: -8.6 }
  : { ip, hidden: 'no', owner: 'Sample Office Internet', place: 'Seattle, United States', lat: 47.6, lon: -122.3 }
