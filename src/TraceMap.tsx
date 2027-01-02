import { useMemo, useState } from 'react'
import type { Backend } from './types'
import type { IpGroup, SignIn } from './evidence'
import { COLORS, findLeads, impossibleTrips, isHidden, isPublicIp, keepLogsLetter, mapSvg, placeOf, sampleFacts, verdict } from './trace'
import type { IpFacts, Lead, Pin } from './trace'
import { errText } from './util'

const save = (name: string, t: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], { type: 'text/plain' })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000) }

/** What the evidence pack takes over from the trace. */
export function tracePins(groups: IpGroup[], picked: Set<string>, leads: Lead[], mine: SignIn[], leakDate: string, facts: Record<string, IpFacts>): Pin[] {
  const out: Pin[] = [], usual = mine.filter((r) => r.ok && r.at < leakDate && !picked.has(r.ip))
  const count = new Map<string, number>(); usual.forEach((r) => count.set(r.location, (count.get(r.location) ?? 0) + 1))
  const top = [...count].sort((a, b) => b[1] - a[1])[0]?.[0], homeRows = usual.filter((r) => r.location === top), h = placeOf(homeRows)
  if (h) out.push({ n: 'N', ip: homeRows[0]!.ip, ...h, kind: 'normal', label: top! })
  let n = 0
  for (const [ip, rows, lead] of [...groups.filter((g) => picked.has(g.ip)).map((g) => [g.ip, g.rows, leads.some((l) => l.ip === g.ip)] as const), ...leads.filter((l) => !picked.has(l.ip)).map((l) => [l.ip, l.rows, true] as const)]) {
    n++; const f = facts[ip], p = placeOf(rows, f)
    if (p) out.push({ n: String(n), ip, ...p, kind: lead ? 'lead' : isHidden(f) ? 'hidden' : f?.hidden === 'no' ? 'open' : 'unknown', label: f?.place ?? rows[0]!.location })
  }
  return out
}

export function TraceMap({ backend, demo, all, mine, person, groups, picked, leakDate, facts, setFacts, contact, company, can }: { backend: Backend; demo: boolean; all: SignIn[]; mine: SignIn[]; person: string; groups: IpGroup[]; picked: Set<string>; leakDate: string; facts: Record<string, IpFacts>; setFacts: (f: Record<string, IpFacts>) => void; contact: string; company: string; can: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null)
  const leads = useMemo(() => findLeads(all, person, picked, leakDate || '0000', facts), [all, person, picked, leakDate, facts])
  const pins = useMemo(() => tracePins(groups, picked, leads, mine, leakDate || '0000', facts), [groups, picked, leads, mine, leakDate, facts])
  const trips = useMemo(() => impossibleTrips(mine, facts), [mine, facts])
  const list = [...groups.filter((g) => picked.has(g.ip)).map((g) => ({ ip: g.ip, rows: g.rows, lead: leads.find((l) => l.ip === g.ip) ?? null })), ...leads.filter((l) => !picked.has(l.ip)).map((l) => ({ ip: l.ip, rows: l.rows, lead: l as Lead | null }))]
  const open = list.filter((x) => isPublicIp(x.ip) && !facts[x.ip])
  const check = async () => {
    setBusy(true); setError(null)
    const out = { ...facts }
    try { for (const x of open.slice(0, 50)) out[x.ip] = demo ? sampleFacts(x.ip) : await backend.checkIp!(x.ip) } catch (e) { setError(errText(e)) }
    setFacts(out); setBusy(false)
  }
  if (!picked.size) return (<><h3>Trace map</h3><p className="bm-note">Tick an unknown address above to see it on the map.</p></>)
  return (<>
    <h3>Trace map</h3>
    <div dangerouslySetInnerHTML={{ __html: mapSvg(pins, true) }} />
    <div className="bm-legend">{[...new Set(pins.map((p) => p.kind))].map((k) => <span key={k}><i style={{ background: COLORS[k][0], outline: k === 'lead' ? '2px solid #dfe3f5' : undefined }} />{COLORS[k][1]}</span>)}{pins.some((p) => !p.exact) && <span>Wide circle: only the country is known</span>}</div>
    {can ? <><div className="row" style={{ margin: '10px 0' }}>
      <button className="btn primary" disabled={busy || !open.length} onClick={() => void check()}>{busy ? 'Checking…' : open.length ? `Check ${Math.min(50, open.length)} for VPN` : 'All checked for VPN'}</button>
    </div>
    <p className="bm-note">Only the addresses are sent, to ipapi.is. No names.</p></>
      : <p className="bm-note">The place on the map comes from your own sign-in log. To see who runs a network, use the "Network owner" link next to each address above.</p>}
    {error && <div className="banner bm-err" role="alert">{error}</div>}
    <div className="col">{list.slice(0, 50).map((x, i) => { const f = facts[x.ip]; return (
      <div key={x.ip} className="item bm-trace"><div><div className="name">{i + 1}. {x.ip} · {f?.place ?? x.rows[0]!.location}{x.lead && ' · possible slip'}</div>
        {x.lead && <div className="bm-warn">{x.lead.why} This address may be closer to the thief. Check first that it is not your own staff.</div>}
        <div className="bm-note">{verdict(f)}{f?.owner && ` Network owner: ${f.owner}.`}{f?.abuse && ` Contact: ${f.abuse}.`}{!f && x.rows.some((r) => r.risk?.includes('anonymizedIPAddress')) && ' Microsoft marked it as an anonymous address.'}</div></div>
        {f?.owner && <button className="btn sm" aria-label={`Keep-logs letter for ${x.ip}`} onClick={() => save(`keep-logs-${x.ip.replace(/[^0-9a-f]/gi, '-')}.txt`, keepLogsLetter({ company, contact, demo }, f, x.rows))}>Keep-logs letter</button>}</div>) })}</div>
    {!leads.length && <p className="bm-note">No slip found: no other address in this log shares a session or an unusual device with the unknown sign-ins. A log of all staff (JSON download) gives the best chance.</p>}
    {trips.length > 0 && <><p><b>{trips.length} impossible trip(s).</b> Nobody can travel this fast, so someone else used the login or a VPN was on.</p><ul className="bm-note">{trips.slice(0, 5).map((t) => <li key={t.to.at + t.to.ip}>{t.from.location} to {t.to.location}: {t.km.toLocaleString()} km in {t.minutes < 120 ? `${t.minutes} minutes` : `${Math.round(t.minutes / 60)} hours`}</li>)}</ul></>}
    <p className="bm-note">The map shows networks, not a person or a home. The police can ask the network owner who used the address. Internet companies delete logs quickly, so report today. Ask the police before you send a keep-logs letter: some hosts warn their customer.</p>
  </>)
}
