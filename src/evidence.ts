/**
 * Police evidence pack. Works ONLY from the company's own Entra sign-in log export: it lists where sign-ins came from.
 * An IP address shows a network, often a VPN or another victim's device - never the identity or home of a person.
 */
export interface SignIn { at: string; user: string; ip: string; location: string; country: string; app: string; ok: boolean; status: string; agent: string; requestId: string; client?: string; requirement?: string; mfa?: string; protocol?: string; session?: string; lat?: number; lon?: number; risk?: string[] }
export interface IpGroup { ip: string; locations: string[]; countries: string[]; first: string; last: string; ok: number; failed: number; rows: SignIn[]; reason: string; suspect: boolean }

export function parseCsv(text: string): string[][] {
  const out: string[][] = []
  let row: string[] = [], cell = '', quoted = false
  const s = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!
    if (quoted) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++ } else quoted = false } else cell += c }
    else if (c === '"') quoted = true
    else if (c === ',') { row.push(cell); cell = '' }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x)) out.push(row); row = [] }
    else cell += c
  }
  row.push(cell); if (row.some((x) => x)) out.push(row)
  return out
}

const COLS = {
  at: ['date (utc)', 'date', 'createddatetime'], user: ['username', 'userprincipalname', 'user principal name'], ip: ['ip address', 'ipaddress'],
  location: ['location'], app: ['application', 'appdisplayname'], status: ['status'], browser: ['browser'], os: ['operating system'], agent: ['user agent', 'useragent'], requestId: ['request id', 'id'],
  client: ['client app'], requirement: ['authentication requirement'], mfa: ['multifactor authentication result'], protocol: ['authentication protocol'], session: ['session id', 'sessionid'],
}
/** Reads the JSON download, which also has coordinates and session numbers. Field names follow Microsoft Graph "signIn". */
function parseJson(text: string): SignIn[] {
  const d = JSON.parse(text.replace(/^\uFEFF/, '')), list: any[] = Array.isArray(d) ? d : Array.isArray(d?.value) ? d.value : []
  const rows = list.flatMap((x): SignIn[] => {
    const r = x?.properties && typeof x.properties === 'object' ? x.properties : x, t = Date.parse(r?.createdDateTime ?? ''), l = r?.location ?? {}, g = l.geoCoordinates ?? {}
    if (!r?.ipAddress || !r.userPrincipalName || Number.isNaN(t)) return []
    const code = Number(r.status?.errorCode ?? NaN), n = (v: unknown) => (typeof v === 'number' ? v : undefined)
    return [{ at: new Date(t).toISOString(), user: String(r.userPrincipalName).toLowerCase(), ip: String(r.ipAddress), location: [l.city, l.state, l.countryOrRegion].filter(Boolean).join(', ') || 'unknown', country: String(l.countryOrRegion ?? '').toUpperCase(), app: String(r.appDisplayName ?? ''), ok: code === 0, status: code === 0 ? 'Success' : `Failure ${Number.isNaN(code) ? '' : code} ${r.status?.failureReason ?? ''}`.trim(),
      agent: String(r.userAgent || [r.deviceDetail?.browser, r.deviceDetail?.operatingSystem].filter(Boolean).join(' / ')), requestId: String(r.id ?? ''), client: String(r.clientAppUsed ?? ''), requirement: String(r.authenticationRequirement ?? ''), mfa: String(r.status?.additionalDetails ?? ''), protocol: String(r.authenticationProtocol ?? ''), session: String(r.sessionId ?? ''), lat: n(g.latitude), lon: n(g.longitude), risk: Array.isArray(r.riskEventTypes_v2) ? r.riskEventTypes_v2.map(String) : [] }]
  })
  if (!rows.length) throw new Error('This JSON file has no sign-ins this app can read. Download it from Sign-in logs in Microsoft Entra.')
  return rows
}
/** Reads the CSV from Entra admin center > Sign-in logs > Download. Dates without a zone are UTC, as the export says. */
export function parseSignIns(text: string): SignIn[] {
  if (/^\uFEFF?\s*[[{]/.test(text)) return parseJson(text)
  const [head, ...body] = parseCsv(text)
  const h = (head ?? []).map((x) => x.trim().toLowerCase())
  const at = (names: string[]) => names.map((n) => h.indexOf(n)).find((i) => i >= 0) ?? -1
  const ix = Object.fromEntries(Object.entries(COLS).map(([k, v]) => [k, at(v)])) as Record<keyof typeof COLS, number>
  const missing = (['at', 'user', 'ip', 'location', 'status'] as const).filter((k) => ix[k] < 0)
  if (missing.length) throw new Error(`This does not look like an Entra sign-in log export in English. Missing column(s): ${missing.map((k) => COLS[k][0]).join(', ')}.`)
  const rows: SignIn[] = []
  for (const r of body) {
    const v = (k: keyof typeof COLS) => (ix[k] >= 0 ? (r[ix[k]] ?? '').trim() : '')
    const raw = v('at')
    const t = Date.parse(/(z|[+-]\d\d:?\d\d)$/i.test(raw) ? raw : /^\d{4}-\d\d-\d\dT/.test(raw) ? raw + 'Z' : raw + ' UTC')
    if (Number.isNaN(t) || !v('ip')) continue
    const location = v('location')
    rows.push({ at: new Date(t).toISOString(), user: v('user').toLowerCase(), ip: v('ip'), location: location || 'unknown', country: location.split(',').pop()!.trim().toUpperCase(), app: v('app'), ok: /^success/i.test(v('status')), status: v('status'), agent: v('agent') || [v('browser'), v('os')].filter(Boolean).join(' / '), requestId: v('requestId'), client: v('client'), requirement: v('requirement'), mfa: v('mfa'), protocol: v('protocol'), session: v('session') })
  }
  return rows
}

/** Group by IP. Before the leak = what is normal for this person; a successful sign-in from a new country after it is suggested as suspect. */
export function groupIps(rows: SignIn[], user: string, leakDate: string): { groups: IpGroup[]; baseline: number; total: number } {
  const mine = rows.filter((r) => r.user === user.toLowerCase()).sort((a, b) => a.at.localeCompare(b.at))
  const before = mine.filter((r) => r.at < leakDate)
  const good = before.filter((r) => r.ok)
  const homeCountries = new Set(good.map((r) => r.country).filter(Boolean)), homeIps = new Set(good.map((r) => r.ip))
  const m = new Map<string, SignIn[]>()
  mine.filter((r) => r.at >= leakDate).forEach((r) => m.set(r.ip, [...(m.get(r.ip) ?? []), r]))
  const groups = [...m.entries()].map<IpGroup>(([ip, rs]) => {
    const countries = [...new Set(rs.map((r) => r.country).filter(Boolean))], ok = rs.filter((r) => r.ok).length
    const newCountry = countries.some((c) => !homeCountries.has(c))
    const reason = !good.length ? 'No earlier sign-ins in this file to compare with. Ask the person.'
      : homeIps.has(ip) ? 'Used before the leak.'
      : newCountry ? `New country after the leak (${ok ? 'sign-in worked' : 'sign-in failed'}).` : 'New address, usual country.'
    return { ip, locations: [...new Set(rs.map((r) => r.location))], countries, first: rs[0]!.at, last: rs[rs.length - 1]!.at, ok, failed: rs.length - ok, rows: rs, reason, suspect: good.length > 0 && !homeIps.has(ip) && newCountry }
  }).sort((a, b) => Number(b.suspect) - Number(a.suspect) || b.ok - a.ok)
  return { groups, baseline: good.length, total: mine.length }
}

export async function sha256(data: ArrayBuffer): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
export interface PackInput { company: string; contact: string; person: string; leak: string; leakDate: string; file: string; hash: string; groups: IpGroup[]; actions: { at: string; action: string; target: string; status: string }[]; what: string; demo: boolean; changes?: { at: string; name: string; kind: string; env: string; ip: string; signIn: string; minutes: number }[]; map?: string; trace?: { ip: string; about: string; owner: string; abuse: string }[]; leads?: { ip: string; place: string; times: string; why: string }[] }
export function evidenceHtml(p: PackInput): string {
  const rows = p.groups.flatMap((g) => g.rows).sort((a, b) => a.at.localeCompare(b.at))
  const table = (head: string[], body: string[][]) => `<table><tr>${head.map((x) => `<th>${esc(x)}</th>`).join('')}</tr>${body.map((r) => `<tr>${r.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</table>`
  return `<!DOCTYPE html><html lang="en"><meta charset="utf-8"><title>Cyber incident evidence pack</title><style>body{font:14px/1.5 Segoe UI,Arial,sans-serif;max-width:1000px;margin:30px auto;padding:0 16px;color:#111;background:#fff}table{border-collapse:collapse;width:100%;margin:8px 0 20px}th,td{border:1px solid #bbb;padding:5px 7px;text-align:left;vertical-align:top;overflow-wrap:anywhere}th{background:#eee}td:first-child,th{overflow-wrap:normal}.n{border:2px solid #a33;padding:10px}</style>
<h1>Cyber incident evidence pack</h1>${p.demo ? '<p class="n"><b>DEMO DATA. Do not send this to anyone.</b></p>' : ''}
<p>Prepared ${esc(new Date().toISOString())}. All times are UTC.</p>
${table(['Item', 'Detail'], [['Company', p.company || 'NOT FILLED IN'], ['Contact', p.contact || 'NOT FILLED IN'], ['Affected account', p.person], ['Leak', `${p.leak || 'unknown source'}${p.leakDate ? `, ${p.leakDate}` : ''}`], ['What happened', p.what || 'NOT FILLED IN']])}
<p class="n"><b>Please read:</b> an IP address shows a network, not a person. It may be a VPN, a proxy or another victim's device, and the location is approximate. Only the network owner, through a lawful request by the police, can link it to a subscriber.</p>
<h2>Addresses the company does not recognise</h2>
${p.groups.length ? table(['IP address', 'Approximate location', 'First seen', 'Last seen', 'Worked', 'Failed', 'Why listed'], p.groups.map((g) => [g.ip, g.locations.join(' / '), g.first, g.last, String(g.ok), String(g.failed), g.reason])) : '<p>None selected.</p>'}
${p.map ? `<h2>Map</h2>${p.map}<p>Places are approximate. N is the normal place of this account.</p>` : ''}
${p.trace?.length ? `<h2>Who runs the networks, and VPN check</h2>${table(['IP address', 'VPN check', 'Network owner', 'Contact for abuse'], p.trace.map((t) => [t.ip, t.about, t.owner, t.abuse]))}` : ''}
${p.leads?.length ? `<h2>Possible slips without VPN</h2><p>These addresses share a session or device text with the unknown sign-ins. This is a lead, not proof, and can be an innocent person.</p>${table(['IP address', 'Approximate location', 'Times', 'Link'], p.leads.map((l) => [l.ip, l.place, l.times, l.why]))}` : ''}
<h2>Sign-in timeline from those addresses</h2>
${rows.length ? table(['Time', 'IP address', 'Location', 'Application', 'Result', 'Device', 'Request ID'], rows.map((r) => [r.at, r.ip, r.location, r.app, r.status, r.agent, r.requestId])) : '<p>None.</p>'}
${p.changes?.length ? `<h2>Items changed within 2 hours after those sign-ins</h2><p>The timing is a lead, not proof. Only the last change of each item is known.</p>${table(['Changed', 'Item', 'Type', 'Environment', 'Sign-in before it', 'IP address', 'Minutes between'], p.changes.map((c) => [c.at, c.name, c.kind, c.env, c.signIn, c.ip, String(c.minutes)]))}` : ''}
<h2>Actions the company took</h2>
${p.actions.length ? table(['Time', 'Action', 'Target', 'Result'], p.actions.map((a) => [a.at, a.action, a.target, a.status])) : '<p>None recorded.</p>'}
<h2>Source file</h2>${table(['File', 'SHA-256'], [[p.file, p.hash]])}
<p>Keep the original file unchanged. The SHA-256 value proves it was not edited later.</p></html>`
}
