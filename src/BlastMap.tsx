import { useEffect, useMemo, useRef, useState } from 'react'
import { agentLabel, atRisk, changedSince, connectorCounts, isClassic, judge, latestDate, leaksToText, lockGate, logRows, parseLeaks, startsQuarantined, worst } from './blast'
import type { ContainEntry, ItemState, Level, ParsedLeaks, ParsedLine } from './blast'
import { FREE_GAP_MS, FREE_MAX, FREE_SOURCE, NotChecked, planFree, statsText, waitText } from './free'
import type { DomainStats } from './free'
import { brandFeeds, checkSettings, cleanDomain, solutionFiles, splitList, zip } from './alertFlow'
import type { AlertSettings } from './alertFlow'
import { evidenceHtml, groupIps, parseSignIns, sha256 } from './evidence'
import type { SignIn } from './evidence'
import { byAddress } from './domain'
import { notePerson } from './live-dash'
import { BrandGuard, OURS } from './BrandGuard'
import { AttackRadar } from './AttackRadar'
import { TraceMap, tracePins } from './TraceMap'
import { findLeads, mapSvg, verdict } from './trace'
import type { IpFacts } from './trace'
import { FireDrill } from './FireDrill'
import { BreachRehearsal, EmergencyCard, SupplierShock } from './Prepare'
import type { DrillRow } from './insight'
import { CloseCase } from './CloseCase'
import { lockedAt } from './cause'
import { briefHtml, sampleSignIns, thiefChanges } from './insight'
import { saveBlob } from './report'
import { runTransfer } from './transferPlan'
import type { Asset, AuditEntry, Backend, BlastFeature, ConnectionInfo, Env, LeakHit, Person } from './types'
import { ago, download, portalUrl, toCsv, errText } from './util'

const store = {
  get<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d } catch { return d } },
  set(k: string, v: unknown) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* ignore */ } },
}
const LEVEL: Record<Level, { text: string; pill: string }> = { high: { text: 'act now', pill: 'bad' }, check: { text: 'check', pill: 'warn' }, low: { text: 'low', pill: 'mut' } }
const AGAIN = 'Then run the deploy script again (double-click Deploy.cmd).'
const FREE = 'Next step: run the deploy script again (double-click Deploy.cmd). It adds the connector "Blast Map Free Checks". When the script waits, create the connection with that name in the browser page it opens. It needs no key and costs nothing.'
const conn = (name: string) => `Next step: open make.powerapps.com, Connections, New connection, and create "${name}". ${AGAIN}`
/** What to do when a feature has no connector. Features that need a key of their own are extras: they are not offered here (see README, "Optional extras"). */
export const NEEDS: Partial<Record<BlastFeature, string>> = {
  freeBreach: `The free breach check is not connected yet. ${FREE} Until then you can use "These are known leaks".`,
  freeStats: `The free domain check is not connected yet. ${FREE}`,
  breachList: `The public list of breached companies is not connected yet. ${FREE}`,
  dns: `The search for lookalike websites is not connected yet. ${FREE} The Power Automate flow already does this search every day.`,
  staff: `The staff list is not connected. ${conn('Office 365 Users')}`,
  connections: `Connections cannot be read yet. ${conn('Power Apps for Admins')}`,
  pause: `Flows cannot be paused yet. ${conn('Power Automate for Admins')}`,
  quarantine: `Agents cannot be quarantined yet. ${conn('Power Platform for Admins V2')}`,
  revoke: `Sessions cannot be ended yet. ${conn('Microsoft Entra ID')}`,
  account: `Sign-in cannot be blocked yet. ${conn('Microsoft Entra ID')}`,
}
type Undo = { id: string; kind: 'pause' | 'quarantine' | 'block' | 'handover'; person: Person; asset?: Asset; to?: Person }
type PersonRow = { email: string; hits: LeakHit[]; unchecked?: string; outside?: boolean }
const SHOW = 200

/** One dot per item, grouped by environment around the person. The lists below carry the same facts as text. */
function BlastChart({ person, assets, st, leakDate, locked }: { person: Person; assets: Asset[]; st: Record<string, ItemState>; leakDate: string; locked: boolean }) {
  const MAX = 90
  const shown = useMemo(() => [...assets].sort((a, b) => Number(changedSince(b, leakDate)) - Number(changedSince(a, leakDate)) || Number(b.state === 'Started') - Number(a.state === 'Started')).slice(0, MAX), [assets, leakDate])
  const envs = [...new Set(shown.map((a) => a.envName))]
  const risk = new Set(atRisk(assets, st).map((a) => a.key))
  const W = 760, H = 460, cx = W / 2, cy = H / 2
  let k = 0
  const gap = envs.length > 1 ? 0.16 : 0, span = (Math.PI * 2 - gap * envs.length) / Math.max(1, shown.length)
  let ang = -Math.PI / 2
  const groups = envs.map((env) => {
    const list = shown.filter((a) => a.envName === env), from = ang
    const dots = list.map((a) => { const t = ang + span / 2; ang += span; const r = k++ % 2 ? 1 : 0.8; return { a, x: cx + Math.cos(t) * 255 * r, y: cy + Math.sin(t) * 165 * r } })
    const mid = (from + ang) / 2; ang += gap
    return { env, dots, lx: cx + Math.cos(mid) * 315, ly: cy + Math.sin(mid) * 208 }
  })
  const paused = shown.filter((a) => st[a.key]?.paused).length, handed = shown.filter((a) => st[a.key]?.handed).length
  return (
    <div>
      <svg className="bm-map" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${assets.length} items run on ${person.name}: ${risk.size} running flows at risk, ${paused} paused, ${handed} handed over`}>
        <ellipse cx={cx} cy={cy} rx="255" ry="165" className="ring" /><ellipse cx={cx} cy={cy} rx="140" ry="90" className="ring" />
        {groups.flatMap((g) => g.dots.map(({ a, x, y }) => <line key={a.key} x1={cx} y1={cy} x2={x} y2={y} className={changedSince(a, leakDate) && !st[a.key]?.paused ? 'hot' : st[a.key]?.handed ? 'cut' : ''} />))}
        {groups.flatMap((g) => g.dots.map(({ a, x, y }) => {
          const s = st[a.key] ?? {}
          return <g key={a.key}><title>{`${a.name} (${a.envName})${s.paused ? ', paused' : s.handed ? ', handed over' : changedSince(a, leakDate) ? ', changed after the leak' : risk.has(a.key) ? ', may stop' : ''}`}</title>
            {changedSince(a, leakDate) && !s.paused && <circle cx={x} cy={y} r="14" className="halo" />}
            <circle cx={x} cy={y} r="8" className={`dot-${a.kind}${s.paused ? ' paused' : ''}${s.handed ? ' handed' : ''}`} /></g>
        }))}
        {groups.map((g) => <text key={g.env} x={Math.min(W - 70, Math.max(70, g.lx))} y={Math.min(H - 8, Math.max(14, g.ly))} textAnchor="middle">{g.env.length > 20 ? g.env.slice(0, 19) + '…' : g.env}</text>)}
        <circle cx={cx} cy={cy} r="34" className={`core${locked ? ' locked' : ''}`} /><text x={cx} y={cy + 5} textAnchor="middle" className="who">{locked ? 'locked' : person.name.split(/\s/)[0]!.slice(0, 9)}</text>
      </svg>
      <div className="bm-legend"><span><i className="sw-app" />app</span><span><i className="sw-flow" />flow</span><span><i className="sw-agent" />agent</span><span><i className="sw-hot" />changed after the leak</span><span><i className="sw-off" />paused or quarantined</span>{assets.length > MAX && <b>Showing {MAX} of {assets.length}. The list below has all of them.</b>}</div>
    </div>)
}

export default function BlastMap({ backend, demo, envs, hidden, focus, onBusy, onAudit, flash }: {
  backend: Backend; demo: boolean; envs: Env[]; hidden: boolean; focus?: { email: string } | null; onBusy: (b: boolean) => void; onAudit: (e: AuditEntry[]) => void; flash: (m: string) => void
}) {
  const can = useMemo(() => backend.blastFeatures?.() ?? ({} as Record<BlastFeature, boolean>), [backend])
  const [me, setMe] = useState<Person | null>(null)
  const [meKnown, setMeKnown] = useState(false)
  const [appUrl, setAppUrl] = useState('')
  const [text, setText] = useState('')
  const [info, setInfo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusyState] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [rows, setRows] = useState<PersonRow[]>([])
  const [scanned, setScanned] = useState<number | null>(null)
  const [domain, setDomain] = useState(demo ? 'contoso.com' : '')
  const [domainDone, setDomainDone] = useState<string | null>(null)
  const [stats, setStats] = useState<DomainStats | null>(null)
  const [help, setHelp] = useState<BlastFeature | null>(null)
  const [ask, setAsk] = useState<ParsedLine[] | null>(null)       // addresses waiting for "yes, send them to the free service"
  const [drill, setDrill] = useState<DrillRow[]>([])
  const [listed, setListed] = useState<string | null>(null)
  const [via, setVia] = useState<'paid' | 'free' | null>(null)
  const results = useRef<HTMLDivElement>(null)
  const paid = !!can.breach, free = !paid && !!can.freeBreach
  const show = () => setTimeout(() => results.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 60)
  /** A button whose connector is missing stays clickable and says what to do. */
  const why = (k: BlastFeature) => help === k && <div className="bm-why" role="status"><div>{NEEDS[k]}</div><button className="btn sm" onClick={() => setHelp(null)}>OK</button></div>
  const clear = () => { setError(null); setHelp(null); setAsk(null); setListed(null); setStats(null); setPerson(null); setScanned(null); setDomainDone(null) }
  const cancel = useRef(false)

  const [person, setPerson] = useState<Person | null>(null)
  const [hits, setHits] = useState<LeakHit[]>([])
  const [assets, setAssets] = useState<Asset[]>([])
  const [conns, setConns] = useState<ConnectionInfo[]>([])
  const [notes, setNotes] = useState<string[]>([])
  const [leakDate, setLeakDate] = useState('')
  const [st, setSt] = useState<Record<string, ItemState>>({})
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [emergency, setEmergency] = useState(false)
  const [dry, setDry] = useState(true)
  const [toEmail, setToEmail] = useState('')
  const [reconnected, setReconnected] = useState(false)
  const [accept, setAccept] = useState(false)
  const [block, setBlock] = useState(false)
  const [locked, setLocked] = useState(false)
  const [ownerCheck, setOwnerCheck] = useState<string | null>(null)
  const [log, setLog] = useState<ContainEntry[]>(() => store.get('occ.blastlog', []))
  const undoKey = `occ.blastundo.${demo ? 'demo' : 'live'}`
  const [undo, setUndo] = useState<Undo[]>(() => (demo ? [] : store.get(undoKey, [])))
  useEffect(() => { store.set('occ.blastlog', log.slice(-500)) }, [log])
  useEffect(() => { if (!demo) store.set(undoKey, undo) }, [undo, undoKey, demo])

  const setBusy = (s: string | null) => { setBusyState(s); onBusy(!!s) }
  const write = (p: Person, action: string, target: string, status: ContainEntry['status'], detail = '') =>
    setLog((l) => [...l, { at: new Date().toISOString(), demo, dryRun: dry, person: p.email, action, target, status, detail }])

  useEffect(() => {
    backend.whoAmI?.().then(({ me: m, params, appUrl: u }) => {
      setMe(m); setMeKnown(!!m); setAppUrl(u ?? ''); if (m && !demo) setDomain((d) => d || m.email.split('@')[1] || '')
      const from = Object.entries(params).find(([k]) => k.toLowerCase() === 'blast')?.[1]
      const parsed = from ? parseLeaks(from) : null        // a link only fills in the box: it never starts an action
      if (parsed?.rows[0]) { setText(parsed.rows[0].email); setInfo('Opened from a breach alert. Press "Check for breaches" to load the details.') }
    }).catch(() => { /* not inside Power Apps */ })
  }, [backend, demo])

  useEffect(() => { if (focus) { setText(focus.email); setInfo('Opened from the dashboard. Press "Check for breaches" to load the details.') } }, [focus])

  const readText = (): ParsedLeaks => {
    const p = parseLeaks(text)
    setText(leaksToText(p.rows))
    setInfo([p.stripped && `${p.stripped} line(s) had extra text that could be a password. It was deleted and not kept.`, p.badLines && `${p.badLines} line(s) had no email address.`].filter(Boolean).join(' ') || null)
    return p
  }
  /** Strip possible passwords the moment a list is pasted, before anything is shown. */
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const p = parseLeaks(e.clipboardData.getData('text'))
    if (!p.stripped) return
    e.preventDefault()
    setText((t) => [t.trim(), leaksToText(p.rows)].filter(Boolean).join('\n'))
    setInfo(`${p.stripped} line(s) had extra text that could be a password. It was deleted and not kept.`)
  }

  const loadStaff = async () => {
    setError(null); setBusy('Loading staff…')
    try {
      const { emails, truncated } = await backend.listStaff!()
      setText(emails.join('\n'))
      setInfo(`${emails.length} staff address(es) loaded.${truncated ? ' The directory has more: this is only the first page.' : ''} ${paid ? 'Checking sends these addresses to Have I Been Pwned.' : `The free check takes ${FREE_MAX} addresses at a time, so put the most important people first.`}`)
    } catch (e) { setError(errText(e)) }
    setBusy(null)
  }

  const rank = { high: 0, check: 1, low: 2 }
  const finish = (out: PersonRow[], n: number, source: 'paid' | 'free') => {
    setRows(out.sort((a, b) => Number(!!a.unchecked) - Number(!!b.unchecked) || rank[worst(a.hits)] - rank[worst(b.hits)]))
    setScanned(n); setVia(source); setBusy(null); show()
  }
  const scan = async () => {
    const { rows: list } = readText()
    if (!list.length) { setError('Add at least one email address.'); return }
    clear(); setRows([])
    if (!paid) {
      // Nothing leaves the browser before the person has seen where the addresses go.
      if (!store.get('occ.freeok', false)) { setAsk(list); return }
      return scanFree(list)
    }
    setProgress(0); cancel.current = false
    setBusy('Testing the breach service…')
    try { await backend.testBreachService!() } catch (e) { setError(`Nobody was checked. ${errText(e)}`); setBusy(null); return }
    const out: PersonRow[] = []
    let n = 0
    for (const l of list) {
      if (cancel.current) break
      setBusy(`Checking ${l.email} (${n + 1} of ${list.length})`)
      try { const h = await backend.checkBreaches!(l.email); notePerson(demo, l.email, h, (x) => judge(x).why); if (h.length) out.push({ email: l.email, hits: h }) }
      catch (e) { out.push({ email: l.email, hits: [], unchecked: errText(e).slice(0, 160) }) }
      n++; setProgress(n / list.length); setRows([...out])
    }
    finish(out, n, 'paid')
  }
  /** Free check: a few addresses, slowly, and it stops at the limit of the service. Whatever got no clear answer is listed as not checked. */
  const scanFree = async (list: ParsedLine[]) => {
    store.set('occ.freeok', true); clear(); setRows([]); setProgress(0); cancel.current = false
    const { now } = planFree(list.length), out: PersonRow[] = []
    let n = 0, stop: string | null = null
    for (const [i, l] of list.entries()) {
      if (i >= now) { out.push({ email: l.email, hits: [], unchecked: `The free check takes ${FREE_MAX} addresses at a time. Check this one in the next run.` }); continue }
      if (cancel.current) { out.push({ email: l.email, hits: [], unchecked: 'You stopped the check.' }); continue }
      if (stop) { out.push({ email: l.email, hits: [], unchecked: stop }); continue }
      setBusy(`Checking ${l.email} (${i + 1} of ${now})`)
      try { const h = await backend.freeBreaches!(l.email); n++; notePerson(demo, l.email, h, (x) => judge(x).why); if (h.length) out.push({ email: l.email, hits: h }) }
      catch (e) {
        if (e instanceof NotChecked && e.rate) stop = `The free service reached its limit. Try again in ${waitText(e.waitSeconds)}.`
        out.push({ email: l.email, hits: [], unchecked: stop ?? errText(e).slice(0, 160) })
      }
      setProgress((i + 1) / now); setRows([...out])
      if (i + 1 < now && !stop && !cancel.current) await new Promise((r) => setTimeout(r, demo ? 50 : FREE_GAP_MS))
    }
    finish(out, n, 'free')
  }
  const useList = () => {
    const { rows: list } = readText()
    if (!list.length) { setError('Add at least one email address.'); return }
    clear()
    setRows(list.map((l) => ({ email: l.email, hits: [{ email: l.email, source: l.source || 'Reported by you', date: l.date, exposed: ['Passwords'], manual: true }] })))
    setListed(`${list.length} address(es) added below as known leaks. Nothing was sent anywhere. Next: press "Show blast map" next to a name.`); show()
  }

  const scanDomain = async () => {
    const d = cleanDomain(domain)
    setDomain(d); clear(); setRows([])
    if (!can.domain) {
      // Without a key there is no list of breached addresses for a domain. Counts from malware logs are shown as what they are.
      setBusy(`Asking the malware logs about ${d}…`)
      try { setStats(await backend.freeDomainStats!(d)) } catch (e) { setError(`${d} was NOT checked. ${errText(e)}`) }
      setBusy(null); return
    }
    setBusy(`Searching all of ${d}…`)
    try {
      const { hits: found, notes: warn } = await backend.scanDomain!(d)
      // Old accounts and shared mailboxes are what a staff list misses, so say which addresses are not in it.
      let staff: Set<string> | null = null
      if (can.staff) try { const s = await backend.listStaff!(); if (!s.truncated) staff = new Set(s.emails) } catch { /* only the label is missing */ }
      const list = byAddress(found).map((r): PersonRow => ({ ...r, outside: staff ? !staff.has(r.email) : undefined }))
      setRows(list.sort((a, b) => rank[worst(a.hits)] - rank[worst(b.hits)] || a.email.localeCompare(b.email)))
      const out = list.filter((r) => r.outside).length
      setDomainDone(`${list.length} address(es) of ${d} are in a known breach.${out ? ` ${out} of them are not active staff.` : ''}`)
      setInfo(warn.join(' ') || null); show()
    } catch (e) { setError(errText(e)) }
    setBusy(null)
  }

  const openPerson = async (r: PersonRow) => {
    setError(null); setBusy(`Finding ${r.email} in your tenant…`)
    try {
      let p: Person
      try { p = await backend.resolveUser(r.email) } catch (e) { throw new Error(`${r.email} was not found in your tenant. The person may have left. (${errText(e).slice(0, 120)})`) }
      const res = await backend.listAssets(p, envs, (_d, _t, name) => setBusy(`Mapping ${name}`))
      let all = res.assets.filter((a) => a.kind !== 'agent' || !a.category || a.category === 'agent' || a.category === 'agentbuilder')
      const warn = res.notes.filter((n) => n.level !== 'info').map((n) => `${n.env}: ${n.text}`)
      if (can.bedrock) {
        setBusy('Reading Amazon Bedrock agents…')
        try { const b = await backend.listBedrockAgents!(p); all = [...all, ...b.assets]; warn.push(b.note) } catch (e) { warn.push(`Amazon Bedrock agents were not read: ${errText(e).slice(0, 200)}`) }
      }
      let c: ConnectionInfo[] = []
      if (can.connections) { const x = await backend.listConnections!(p, envs, (n) => setBusy(`Reading connections in ${n}`)); c = x.connections; warn.push(...x.notes) }
      const date = latestDate(r.hits)
      setPerson(p); setHits(r.hits); setAssets(all); setConns(c); setNotes(warn); setLeakDate(date)
      setSt(Object.fromEntries(all.filter(startsQuarantined).map((a) => [a.key, { paused: true }]))); setSel(new Set(all.filter((a) => a.kind === 'flow' && a.state === 'Started' && !changedSince(a, date)).map((a) => a.key)))
      setReconnected(false); setAccept(false); setBlock(false); setLocked(false); setOwnerCheck(null); setEmergency(false); setDry(true)
    } catch (e) { setError(errText(e)) }
    setBusy(null)
  }

  const suspicious = assets.filter((a) => changedSince(a, leakDate))
  const toPause = suspicious.filter((a) => a.kind === 'flow' && a.state === 'Started' && !st[a.key]?.paused)
  const classic = assets.filter(isClassic), otherAgents = assets.filter((a) => a.kind === 'agent' && !isClassic(a))
  const risky = atRisk(assets, st)
  const handed = assets.filter((a) => st[a.key]?.handed)
  const movable = assets.filter((a) => a.category !== 'bedrock')
  const chosen = movable.filter((a) => sel.has(a.key) && !st[a.key]?.handed)
  const mark = (key: string, s: ItemState) => setSt((m) => ({ ...m, [key]: { ...m[key], ...s } }))

  const pause = async () => {
    const p = person!
    setError(null)
    for (const a of toPause) {
      setBusy(`${dry ? 'Simulating' : 'Pausing'} ${a.name}`)
      if (dry) { write(p, 'Pause flow', a.name, 'dry'); continue }
      try {
        const r = await backend.setFlowState!(a, false)
        setUndo((u) => [...u, { id: `p:${a.key}:${Date.now()}`, kind: 'pause', person: p, asset: a }])
        if (r === true) mark(a.key, { paused: true, err: undefined }); else mark(a.key, { err: 'Pause was accepted but not confirmed. Check the flow in Power Automate.' })
        write(p, 'Pause flow', a.name, r === true ? 'done' : 'unconfirmed')
      } catch (e) { mark(a.key, { err: errText(e).slice(0, 240) }); write(p, 'Pause flow', a.name, 'failed', errText(e).slice(0, 300)) }
    }
    setBusy(null); flash(dry ? 'Dry run: nothing was changed' : 'Pause step finished')
  }

  const quarantine = async (list: Asset[]) => {
    const p = person!
    setError(null)
    for (const a of list) {
      setBusy(`${dry ? 'Simulating' : 'Quarantining'} ${a.name}`)
      if (dry) { write(p, 'Quarantine agent', a.name, 'dry'); continue }
      try {
        const r = await backend.setAgentQuarantine!(a, true)
        setUndo((u) => [...u, { id: `q:${a.key}:${Date.now()}`, kind: 'quarantine', person: p, asset: a }])
        if (r === true) mark(a.key, { paused: true, err: undefined }); else mark(a.key, { err: 'Quarantine was accepted but not confirmed. Check the agent in Copilot Studio.' })
        write(p, 'Quarantine agent', a.name, r === true ? 'done' : 'unconfirmed')
      } catch (e) { mark(a.key, { err: errText(e).slice(0, 240) }); write(p, 'Quarantine agent', a.name, 'failed', errText(e).slice(0, 300)) }
    }
    setBusy(null); flash(dry ? 'Dry run: nothing was changed' : 'Quarantine step finished')
  }

  const handOver = async () => {
    const p = person!
    setError(null); setOwnerCheck(null); setBusy('Looking up the new owner…')
    try {
      const to = await backend.resolveUser(toEmail.trim())
      if (to.id === p.id) throw new Error('The safe owner must be a different person.')
      if (rows.some((r) => r.email === to.email.toLowerCase() && r.hits.length && worst(r.hits) === 'high')) throw new Error(`${to.email} is in this leak list too. Choose another safe owner.`)
      // Without the paid connector the free service is asked, but only after the person agreed once to send addresses there.
      const freeOk = !can.breach && !!can.freeBreach && !!store.get('occ.freeok', false)
      if (!can.breach && !freeOk) setOwnerCheck(`${to.email} was NOT checked for leaks. Check this address with "Check for breaches" first.`)
      if (can.breach || freeOk) {
        setBusy(`Checking that ${to.email} is safe…`)
        let found: LeakHit[] | null = null
        try { if (can.breach) { await backend.testBreachService!(); found = await backend.checkBreaches!(to.email) } else found = await backend.freeBreaches!(to.email) } catch (e) { setOwnerCheck(`${to.email} could NOT be checked for leaks: ${errText(e).slice(0, 160)}`) }
        if (found?.length && worst(found) === 'high') throw new Error(`Stopped. ${to.email} has an urgent leak too (${found.filter((h) => judge(h).level === 'high').map((h) => h.source).join(', ')}). Nothing was moved. Choose another safe owner.`)
        if (found) setOwnerCheck(found.length && worst(found) === 'check' ? `${to.email} is in an older breach with passwords. Ask them to change their password first.` : `${to.email} has no urgent leak that we know of.`)
      }
      const out = await runTransfer({
        backend, items: chosen, to, opts: { mode: 'replace', removeOldOwner: true }, dry, prepare: true, batch: `blast ${new Date().toISOString()}`,
        hooks: { status: (key, s, err, note) => { if (s === 'failed') mark(key, { err: [err, note].filter(Boolean).join(' ').slice(0, 300) }) }, message: (m) => setBusy(m.split('\n')[0]!) },
      })
      onAudit(out.entries)
      const moved = new Set(out.movedKeys), accepted = new Set(out.acceptedKeys)
      for (const e of out.entries) write(p, `Hand over to ${to.email}`, e.name, e.status === 'done' ? (moved.has(e.assetKey) ? 'done' : 'unconfirmed') : e.status === 'dry' ? 'dry' : 'failed', (e.error ?? e.note ?? '').slice(0, 300))
      if (!dry) {
        const done = chosen.filter((a) => accepted.has(a.key))
        done.forEach((a) => mark(a.key, moved.has(a.key) ? { handed: true, unconfirmed: false, err: undefined } : { unconfirmed: true, err: 'Accepted, but the new owner could not be confirmed. Check it in the portal.' }))
        setUndo((u) => [...u, ...done.map((a): Undo => ({ id: `h:${a.key}:${Date.now()}`, kind: 'handover', person: p, asset: a, to }))])
        setReconnected(false)
      }
      const bad = out.entries.filter((e) => e.status === 'failed' || e.status === 'skipped').length
      if (bad) setError(`${bad} item(s) were not handed over. The reason is next to each item.`)
      flash(dry ? 'Dry run: nothing was changed' : `${moved.size} item(s) handed over`)
    } catch (e) { setError(errText(e)) }
    setBusy(null)
  }

  const gate = person ? lockGate({ person, me, dry, emergency, risky: risky.length, handed: handed.length, reconnected, accept }) : { ok: false as const, why: '' }
  const lock = async (force = false): Promise<string[]> => {
    const p = person!
    if (!gate.ok) return ['The login was NOT locked.']
    setError(null)
    const fail: string[] = []
    // Microsoft's order: block sign-in first, then revoke, so no new session can start in between.
    if (block || force) {
      setBusy('Blocking sign-in…')
      if (dry) write(p, 'Block sign-in', p.email, 'dry')
      else try { await backend.setAccountEnabled!(p, false); setUndo((u) => [...u, { id: `b:${p.id}:${Date.now()}`, kind: 'block', person: p }]); write(p, 'Block sign-in', p.email, 'unconfirmed', 'Accepted by Microsoft Entra. This connector cannot read the result back.') }
      catch (e) { fail.push(`Sign-in was NOT blocked: ${errText(e)}`); write(p, 'Block sign-in', p.email, 'failed', errText(e).slice(0, 300)) }
    }
    setBusy('Revoking sessions…')
    if (dry) write(p, 'Revoke sessions', p.email, 'dry')
    else try { await backend.revokeSessions!(p); setLocked(true); write(p, 'Revoke sessions', p.email, 'unconfirmed', 'Accepted by Microsoft Entra. Open access tokens can work for about 1 more hour.') }
    catch (e) { fail.push(`Sessions were NOT revoked: ${errText(e)}`); write(p, 'Revoke sessions', p.email, 'failed', errText(e).slice(0, 300)) }
    if (fail.length) setError(fail.join(' '))
    else flash(dry ? 'Dry run: nothing was changed' : 'Sessions revoked')
    setBusy(null)
    return fail
  }

  /** One button for an attack that is happening now: the login first, then what was changed. Everything except the session revoke has Undo. */
  const oddAgents = classic.filter((a) => changedSince(a, leakDate) && !st[a.key]?.paused)
  const stopAttack = async () => {
    const fail = await lock(can.account)
    if (!can.account) fail.push('Sign-in was not blocked: the connector is missing.')
    if (toPause.length) { if (can.pause) await pause(); else fail.push('Changed flows were not paused: the connector is missing.') }
    if (oddAgents.length) { if (can.quarantine) await quarantine(oddAgents); else fail.push('Changed agents were not quarantined: the connector is missing.') }
    if (fail.length) setError(fail.join(' ')); else flash(dry ? 'Dry run: nothing was changed' : 'Attack steps sent. Check the result of each item.')
  }

  const undoOne = async (u: Undo) => {
    setError(null); setBusy('Undoing…')
    const what = u.kind === 'block' ? u.person.email : u.asset!.name
    const add = (status: ContainEntry['status'], detail = '') => setLog((l) => [...l, { at: new Date().toISOString(), demo, dryRun: false, person: u.person.email, action: `Undo ${u.kind}`, target: what, status, detail }])
    try {
      let confirmed: boolean | null = null
      if (u.kind === 'pause') confirmed = await backend.setFlowState!(u.asset!, true)
      else if (u.kind === 'quarantine') confirmed = await backend.setAgentQuarantine!(u.asset!, false)
      else if (u.kind === 'block') await backend.setAccountEnabled!(u.person, true)
      else {
        const a: Asset = { ...u.asset!, ownerId: u.to!.id, ownerName: u.to!.name, ownerEmail: u.to!.email }
        await backend.transfer(a, u.person, { mode: 'replace', removeOldOwner: true })
        confirmed = backend.verifyOwner ? await backend.verifyOwner(a, u.person) : null
        onAudit([{ at: new Date().toISOString(), assetKey: a.key, name: a.name, kind: a.kind, envName: a.envName, from: u.to!, to: u.person, mode: 'replace', status: 'done', dryRun: false, batch: 'blast undo' }])
      }
      add(confirmed === true ? 'done' : 'unconfirmed')
      if (u.asset) mark(u.asset.key, u.kind === 'pause' || u.kind === 'quarantine' ? { paused: false, err: undefined } : { handed: false, unconfirmed: false, err: undefined })
      setUndo((l) => l.filter((x) => x.id !== u.id))
      flash(confirmed === true ? `Undone: ${what}` : `Undo sent for ${what}. Please check it.`)
    } catch (e) { add('failed', errText(e).slice(0, 300)); setError(`Undo failed for ${what}: ${errText(e)}`) }
    setBusy(null)
  }

  const missing = (Object.keys(NEEDS) as BlastFeature[]).filter((k) => !can[k] && !(k === 'freeBreach' && paid) && !(k === 'freeStats' && can.domain))
  const off = (k: BlastFeature) => () => setHelp(k)
  const order = emergency ? (['lock', 'pause', 'hand'] as const) : (['pause', 'hand', 'lock'] as const)
  const steps = {
    pause: (
      <>
        <h3>Pause flows changed after the leak</h3>
        <p className="bm-note">{toPause.length ? `${toPause.length} running flow(s) changed on or after ${leakDate}. Someone else may have edited them.` : leakDate ? 'No running flow changed after the leak date.' : 'Set the leak date above to find changed flows.'}</p>
        <button className={`btn primary${can.pause ? '' : ' need'}`} disabled={!!busy || (can.pause && !toPause.length)} onClick={can.pause ? pause : off('pause')}>{dry ? 'Test pause' : `Pause ${toPause.length} flow(s)`}</button>
        {why('pause')}
      </>),
    hand: (
      <>
        <h3>Hand over to a safe owner</h3>
        <p className="bm-note">{chosen.length} item(s) ticked in the list. Running flows are ticked for you.</p>
        <div className="row"><input aria-label="Safe owner email" type="email" placeholder="safe.owner@company.com" value={toEmail} disabled={!!busy} onChange={(e) => setToEmail(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
          <button className="btn primary" disabled={!!busy || !chosen.length || !toEmail.includes('@')} onClick={handOver}>{dry ? 'Test hand over' : `Hand over ${chosen.length}`}</button></div>
        {ownerCheck && <p className="bm-note" role="status"><b>New owner check:</b> {ownerCheck}</p>}
        {handed.length > 0 && <label className="row bm-check"><input type="checkbox" checked={reconnected} onChange={(e) => setReconnected(e.target.checked)} /> The new owner opened the {handed.length} moved item(s) and signed in to their connections</label>}
        <p className="bm-note">A new owner is not enough: a moved flow keeps using the old person's connections until the new owner signs in to their own.{paid && ' The new owner is checked for leaks first, so you do not hand the keys to another stolen login.'}</p>
      </>),
    lock: (
      <>
        <h3>Lock the login</h3>
        <label className="row bm-check"><input type="checkbox" checked={block && !!can.account} onChange={(e) => (can.account ? setBlock(e.target.checked) : setHelp('account'))} /> Also block sign-in until the password is changed</label>
        {why('account')}
        {!dry && (emergency || risky.length > 0 || (handed.length > 0 && !reconnected) || !handed.length) && <label className="row bm-check"><input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} /> {risky.length ? `Lock now. I accept that ${risky.length} running flow(s) may stop.` : 'Lock this login now.'}</label>}
        {!dry && !gate.ok && <p className="bm-note warn">{gate.why}</p>}
        {!dry && !meKnown && <p className="bm-note warn">This app could not tell who you are. Make sure this is not your own account.</p>}
        <button className={`btn ${dry ? 'primary' : 'danger'}${can.revoke ? '' : ' need'}`} disabled={!!busy || (can.revoke && (!gate.ok || (locked && !dry)))} onClick={can.revoke ? () => void lock() : off('revoke')}>{dry ? 'Test lock' : locked ? 'Sessions revoked' : 'Revoke sessions'}</button>
        {why('revoke')}
        <p className="bm-note">Open access can last about 1 more hour. Accounts synced from a local Active Directory must also be disabled there.</p>
      </>),
  }

  return (
    <div style={hidden ? { display: 'none' } : undefined} className="bm">
      <section className="card">
        <h2>Is anyone in your company in a breach?</h2>
        <p className="bm-note">One email per line. For a known leak you can add the source and date: <code>name@company.com, source, 2026-12-01</code>. Never paste passwords.</p>
        <textarea aria-label="Email addresses to check" rows={4} value={text} disabled={!!busy} onPaste={onPaste} onChange={(e) => setText(e.target.value)} placeholder={demo ? 'alex.morgan@contoso.com\npriya.shah@contoso.com' : 'name@company.com'} />
        <div className="row" style={{ marginTop: 10 }}>
          <button className={`btn primary${paid || free ? '' : ' need'}`} disabled={!!busy || ((paid || free) && !text.trim())} onClick={paid || free ? scan : off('freeBreach')}>Check for breaches</button>
          <button className="btn line" disabled={!!busy || !text.trim()} onClick={useList}>These are known leaks</button>
          <button className={`btn${can.staff ? '' : ' need'}`} disabled={!!busy} onClick={can.staff ? loadStaff : off('staff')}>Load all staff</button>
          {busy?.startsWith('Checking') && <button className="btn" onClick={() => { cancel.current = true }}>Stop</button>}
        </div>
        {!text.trim() && !busy && <p className="bm-note">Type an email address in the box first. Then the first two buttons work.</p>}
        {!busy && text.trim() && <p className="bm-note">{paid ? '"Check for breaches" asks Have I Been Pwned with your own key.' : free ? `"Check for breaches" asks the free service ${FREE_SOURCE}. ` : ''}"These are known leaks" sends nothing: use it when you already know a login leaked.</p>}
        {why('freeBreach')}{why('staff')}
        {ask && <div className="bm-why" role="alertdialog" aria-label="Send addresses to the free breach service?">
          <div><b>Send {Math.min(ask.length, FREE_MAX)} address(es) to {FREE_SOURCE}?</b> The free check sends each address to xposedornot.com, a public breach search service. Nothing else is sent, and no key is needed. You are asked this once in this browser. Later checks, also of a new safe owner, go to the same service.
            <ul><li>It is limited: {FREE_MAX} addresses per run and about 25 per hour.{ask.length > FREE_MAX ? ` The other ${ask.length - FREE_MAX} stay "not checked".` : ''}</li><li>It knows fewer breaches than paid services, so no hit does not mean safe.</li><li>The service says its free use is for personal and low-volume checks. For regular checks of all staff, use one of its plans or another service.</li></ul></div>
          <div className="row"><button className="btn primary" onClick={() => void scanFree(ask)}>Send and check</button><button className="btn" onClick={() => setAsk(null)}>Cancel</button></div></div>}
        <div className="row" style={{ marginTop: 10 }}>
          <input aria-label="Domain to check" placeholder="company.com" value={domain} disabled={!!busy} onChange={(e) => setDomain(e.target.value)} style={{ maxWidth: 260 }} />
          <button className={`btn primary${can.domain || can.freeStats ? '' : ' need'}`} disabled={!!busy || ((can.domain || !!can.freeStats) && !/\.[a-z]/i.test(domain))} onClick={can.domain || can.freeStats ? scanDomain : off('freeStats')}>{can.domain ? 'Check whole domain' : 'Check domain in malware logs'}</button></div>
        <p className="bm-note">{can.domain ? 'The whole domain also covers old staff and shared mailboxes. Only the domain name is sent.' : 'Counts the computers with stolen logins for your domain. Only the domain name is sent, to Hudson Rock. It is a count, not a list of addresses.'}</p>
        {why('freeStats')}
        <div aria-live="polite">
          {busy && <div style={{ marginTop: 12 }}><span className="spin" /> {busy}{busy.startsWith('Checking') && <div className="progress" style={{ marginTop: 8 }}><i style={{ width: `${Math.max(3, progress * 100)}%` }} /></div>}</div>}
          {info && <p className="bm-note">{info}</p>}
          {listed && !busy && <p className="bm-done"><b>{listed}</b></p>}
          {scanned !== null && !busy && <p className="bm-done"><b>{rows.filter((r) => r.hits.length).length} of {scanned} checked address(es) are in a known breach.</b> {rows.some((r) => r.unchecked) && <b className="bm-warn">{rows.filter((r) => r.unchecked).length} were NOT checked. </b>}{via === 'free' ? `Source: ${FREE_SOURCE} (free). It knows fewer breaches than paid services. ` : ''}No hit does not prove there was no breach.</p>}
          {domainDone && !busy && <p className="bm-done"><b>{domainDone}</b> This covers breaches that Have I Been Pwned knows, not the whole dark web.</p>}
          {stats && !busy && <p className="bm-done"><b>{statsText(stats)}</b> Source: Hudson Rock (free). These are counts only. The addresses of your domain were NOT searched in breaches.{stats.staff > 0 ? ' Next: find the infected computers (ask staff, run a malware scan), then change the passwords from a clean device.' : ' A count of 0 does not prove that no computer is infected.'}</p>}
        </div>
        {error && <div className="banner bm-err" role="alert">{error}</div>}
        {missing.length > 0 && <details className="bm-note"><summary>{missing.length} part(s) are not connected yet</summary><ul>{missing.map((k) => <li key={k}>{NEEDS[k]}</li>)}</ul></details>}
        <div ref={results} />
        {rows.length > 0 && !envs.length && <p className="bm-note warn">"Show blast map" is off until the list of environments is loaded. Wait a moment. If it stays off, open the Ownership tab: it shows the reason.</p>}
        {rows.length > 0 && !busy && <button className="btn sm" onClick={() => download('breached-addresses.csv', toCsv(rows.flatMap((r) => (r.hits.length ? r.hits.map((h) => ({ Email: r.email, ActiveStaff: r.outside === undefined ? '' : r.outside ? 'no' : 'yes', Breach: h.source, Date: h.date ?? '', Exposed: h.exposed.join('; '), Urgency: LEVEL[judge(h).level].text, NotChecked: '' })) : [{ Email: r.email, ActiveStaff: '', Breach: '', Date: '', Exposed: '', Urgency: '', NotChecked: r.unchecked ?? '' }]))), 'text/csv')}>Download list</button>}
        {rows.length > SHOW && <p className="bm-note">Showing the {SHOW} most urgent of {rows.length}. The download has all of them.</p>}
        {rows.length > 0 && <div className="col" style={{ marginTop: 12 }}>{rows.slice(0, SHOW).map((r) => (
          <div key={r.email} className="item bm-person"><div><div className="name">{r.email}</div>{r.outside && <div className="bm-note warn">Not active staff. It can be an old account or a shared mailbox: make sure nobody can sign in with it.</div>}
            {r.unchecked ? <div className="bm-note warn"><b>NOT checked:</b> {r.unchecked}</div> : r.hits.slice(0, 4).map((h, i) => <div key={i} className="bm-note"><b>{h.source}</b>{h.date ? `, ${h.date}` : ''}. {judge(h).why}</div>)}
            {r.hits.length > 4 && <div className="bm-note">and {r.hits.length - 4} more</div>}</div>
            <div className="bm-side">{r.hits.length > 0 && <><span className={`pill ${LEVEL[worst(r.hits)].pill}`}>{LEVEL[worst(r.hits)].text}</span><button className="btn sm" disabled={!!busy || !envs.length} onClick={() => openPerson(r)}>Show blast map</button></>}</div></div>))}</div>}
      </section>

      <FireDrill backend={backend} demo={demo} envs={envs} text={text} busy={busy} setBusy={setBusy} canConns={!!can.connections} onRows={setDrill} />
      <SupplierShock backend={backend} demo={demo} envs={envs} text={text} busy={busy} setBusy={setBusy} needList={can.breachList ? undefined : NEEDS.breachList} needConns={can.connections ? undefined : NEEDS.connections} />
      <BreachRehearsal backend={backend} demo={demo} envs={envs} text={text} busy={busy} setBusy={setBusy} canConns={!!can.connections} />
      <EmergencyCard demo={demo} drill={drill} />

      {person && (<>
        <section className="card">
          <div className="row"><div><h2>What runs on {person.name}</h2><div className="bm-note">{person.email} · {hits.length} breach(es)</div></div><div className="spacer" />
            <button className="btn sm" disabled={!!busy} onClick={() => { saveBlob('manager-brief.html', briefHtml({ person, hits, leakDate, assets, st, locked, blocked: undo.some((u) => u.kind === 'block' && u.person.id === person.id), reconnected, notes: notes.length, demo }), 'text/html'); flash('Manager brief downloaded') }}>Download manager brief</button>
            <label className="bm-note">Leak date <input type="date" value={leakDate} disabled={!!busy} onChange={(e) => setLeakDate(e.target.value)} /></label></div>
          <div className="bm-facts"><div><b>{risky.length}</b> running flows may stop if you lock now</div><div className={suspicious.length ? 'bad' : ''}><b>{suspicious.length}</b> items changed after the leak</div><div><b>{assets.filter((a) => a.kind === 'agent').length}</b> AI agents</div><div><b>{can.connections ? conns.length : '?'}</b> connections{conns.length > 0 && <span className="bm-note"> ({connectorCounts(conns).slice(0, 3).map(([n, c]) => `${n} ${c}`).join(', ')})</span>}</div></div>
          {assets.length ? <BlastChart person={person} assets={assets} st={st} leakDate={leakDate} locked={locked} /> : <div className="empty">This person owns nothing in the scanned environments. You can still lock the login.</div>}
          {notes.length > 0 && <details className="bm-note"><summary>{notes.length} scan note(s)</summary><ul>{notes.map((n, i) => <li key={i}>{n}</li>)}</ul></details>}
        </section>

        <section className="card">
          <h2>Contain it</h2>
          <div className="row" style={{ margin: '10px 0' }}>
            <div className="seg"><button className={!emergency ? 'on' : ''} aria-pressed={!emergency} disabled={!!busy} onClick={() => { setEmergency(false); setAccept(false) }}>Protect the business first</button><button className={emergency ? 'on' : ''} aria-pressed={emergency} disabled={!!busy} onClick={() => { setEmergency(true); setAccept(false) }}>Thief is active now</button></div>
            <label className="row bm-check"><input type="checkbox" checked={dry} disabled={!!busy} onChange={(e) => { setDry(e.target.checked); setAccept(false) }} /> <b>Dry run</b> (change nothing)</label>
          </div>
          <p className="bm-note">{emergency ? 'Lock first and repair flows after. Use this if you see strange sign-ins or edits right now.' : 'Move the flows, then lock. Every minute before the lock also gives a thief more time.'}</p>
          {emergency && <div className="bm-stop"><p><b>Stop the attack</b> does this in order: {can.account ? 'block sign-in, ' : ''}end all sessions{toPause.length ? `, pause ${toPause.length} changed flow(s)` : ''}{oddAgents.length ? `, quarantine ${oddAgents.length} changed agent(s)` : ''}. {risky.length > 0 && `${risky.length} running flow(s) may stop.`}</p>
            {!dry && !gate.ok && <p className="bm-note warn">{person.id.toLowerCase() === me?.id.toLowerCase() ? gate.why : 'First tick "Lock now" in step 1 below.'}</p>}
            <button className={`btn ${dry ? 'primary' : 'danger'}${can.revoke ? '' : ' need'}`} disabled={!!busy || (can.revoke && (!gate.ok || (locked && !dry)))} onClick={can.revoke ? () => void stopAttack() : off('revoke')}>{dry ? 'Test stop the attack' : 'Stop the attack'}</button></div>}
          <ol className="bm-steps">{order.map((k) => <li key={k}>{steps[k]}</li>)}
            <li><h3>Finish by hand</h3><ul className="bm-note"><li>Reset the password and check the person's sign-in methods for ones they do not know.</li><li>If malware took the login, clean or replace the device before a new password is used on it.</li><li>Change passwords and keys stored in this person's flows.</li><li>Sign out of apps that keep their own session. Microsoft Entra cannot do that.</li></ul></li></ol>
        </section>

        {classic.length + otherAgents.length > 0 && <section className="card">
          <div className="row"><h2>Classic Copilot Studio agents</h2><div className="spacer" />{classic.some((a) => !st[a.key]?.paused) && <button className={`btn${can.quarantine ? '' : ' need'}`} disabled={!!busy} onClick={can.quarantine ? () => quarantine(classic.filter((a) => !st[a.key]?.paused)) : off('quarantine')}>{dry ? 'Test quarantine all' : `Quarantine all ${classic.filter((a) => !st[a.key]?.paused).length}`}</button>}</div>
          <p className="bm-note">Quarantine blocks the agent for all users until you undo it. Makers can still test it. Blast Map never chats with an agent, so it does not use the agent's Copilot credits.</p>
          {why('quarantine')}
          {classic.length === 0 && <p>This person owns no classic agents.</p>}
          <div className="col">{[...classic].sort((a, b) => Number(changedSince(b, leakDate)) - Number(changedSince(a, leakDate))).map((a) => { const s = st[a.key] ?? {}; return (
            <div key={a.key} className="item"><div><div className="name">{a.name}</div><div className="bm-note">{a.envName}, changed {ago(a.modifiedTime)}. <a href={portalUrl(a)} target="_blank" rel="noreferrer">Open in Copilot Studio</a></div>{s.err && <div className="bm-note warn">{s.err}</div>}</div>
              <div className="bm-side">{changedSince(a, leakDate) && <span className="pill bad">after the leak</span>}{s.paused ? <span className="pill ok">quarantined</span> : <button className="btn sm" aria-label={`${dry ? 'Test quarantine' : 'Quarantine'} ${a.name}`} disabled={!!busy} onClick={can.quarantine ? () => quarantine([a]) : off('quarantine')}>{dry ? 'Test quarantine' : 'Quarantine'}</button>}</div></div>) })}</div>
          {otherAgents.length > 0 && <p className="bm-note">Also owned, but quarantine is not offered here: {otherAgents.map((a) => `${a.name} (${agentLabel(a)})`).join(', ')}. You can hand them over below.</p>}
        </section>}

        <section className="card tw"><table className="bm-table"><thead><tr><th>Hand over</th><th>Name</th><th>Type</th><th>Environment</th><th>Changed</th><th>Status</th></tr></thead>
          <tbody>{assets.map((a) => { const s = st[a.key] ?? {}; const aws = a.category === 'bedrock'; return (
            <tr key={a.key}><td><input type="checkbox" aria-label={`Hand over ${a.name}`} disabled={!!busy || aws || s.handed} checked={sel.has(a.key)} onChange={() => setSel((x) => { const n = new Set(x); n.has(a.key) ? n.delete(a.key) : n.add(a.key); return n })} /></td>
              <td><div className="name">{a.name}</div>{!aws && <a className="bm-note" href={portalUrl(a)} target="_blank" rel="noreferrer">Open</a>}{s.err && <div className="bm-note warn">{s.err}</div>}</td>
              <td>{a.kind === 'agent' ? agentLabel(a) : a.kind}</td><td>{a.envName}</td><td>{ago(a.modifiedTime)}{changedSince(a, leakDate) && <div><span className="pill bad">after the leak</span></div>}</td>
              <td>{aws ? 'handle in AWS' : s.paused && s.handed ? `handed over, ${a.kind === 'agent' ? 'quarantined' : 'paused'}` : s.paused ? (a.kind === 'agent' ? 'quarantined' : 'paused') : s.handed ? 'handed over' : s.unconfirmed ? 'not confirmed' : a.state}</td></tr>) })}</tbody></table></section>

        <Evidence backend={backend} canIp={!!can.ip} key={person.id} person={person} assets={assets} hits={hits} leakDate={leakDate} demo={demo} log={log} flash={flash} openItems={suspicious.filter((a) => !st[a.key]?.paused).length} />
      </>)}

      {(undo.length > 0 || log.length > 0) && <section className="card">
        <div className="row"><h2>Actions log</h2><div className="spacer" /><button className="btn sm" disabled={!log.length} onClick={() => download('blast-map-log.csv', toCsv(logRows(log)), 'text/csv')}>Download CSV</button></div>
        {undo.length > 0 && <div className="col" style={{ margin: '10px 0' }}>{undo.map((u) => <div key={u.id} className="item"><div>{u.kind === 'pause' ? `Paused: ${u.asset!.name}` : u.kind === 'quarantine' ? `Quarantined: ${u.asset!.name}` : u.kind === 'block' ? `Sign-in blocked: ${u.person.email}` : `Handed to ${u.to!.email}: ${u.asset!.name}`}</div><button className="btn sm bm-side" disabled={!!busy} onClick={() => undoOne(u)}>Undo</button></div>)}</div>}
        <p className="bm-note">Stored in this browser only. A session revoke cannot be undone: the person just signs in again.</p>
        <div className="tw"><table><tbody>{[...log].reverse().slice(0, 30).map((l, i) => <tr key={i}><td>{new Date(l.at).toLocaleString()}</td><td>{l.action}</td><td>{l.target}</td><td><span className={`pill ${l.status === 'failed' ? 'bad' : l.status === 'done' ? 'ok' : 'warn'}`}>{l.status === 'dry' ? 'dry run' : l.status === 'unconfirmed' ? 'sent, not confirmed' : l.status}</span>{l.demo && ' demo'}</td></tr>)}</tbody></table></div>
      </section>}

      <AttackRadar me={me} demo={demo} onPeople={(x) => { setText(x.join('\n')); window.scrollTo({ top: 0, behavior: 'smooth' }); flash('Added at the top. Press "Check for breaches" or "These are known leaks".') }} />
      <BrandGuard me={demo ? null : me} demo={demo} backend={backend} can={!!can.search} dns={!!can.dns} />
      <AutoAlerts me={demo ? null : me} appUrl={appUrl} flash={flash} keyed={paid} />
    </div>)
}

/** Evidence for a police report, from the company's own sign-in logs. */
function Evidence({ backend, canIp, person, assets, hits, leakDate, demo, log, flash, openItems }: { backend: Backend; canIp: boolean; openItems: number; person: Person; assets: Asset[]; hits: LeakHit[]; leakDate: string; demo: boolean; log: ContainEntry[]; flash: (m: string) => void }) {
  const [file, setFile] = useState<{ name: string; hash: string; rows: SignIn[] } | null>(null)
  const [pick, setPick] = useState<Set<string>>(new Set())
  const [f, setF] = useState({ company: '', contact: '', what: '' })
  const [facts, setFacts] = useState<Record<string, IpFacts>>({})
  const [error, setError] = useState<string | null>(null)
  const res = useMemo(() => (file ? groupIps(file.rows, person.email, leakDate || '0000') : null), [file, person, leakDate])
  useEffect(() => { setPick(new Set(res?.groups.filter((g) => g.suspect).map((g) => g.ip))) }, [res])
  const changes = useMemo(() => thiefChanges(assets, res?.groups.filter((g) => pick.has(g.ip)).flatMap((g) => g.rows) ?? []), [assets, res, pick])
  const load = async (x: File | undefined) => {
    if (!x) return
    setError(null); setFile(null)
    try { const buf = await x.arrayBuffer(); setFile({ name: x.name, hash: await sha256(buf), rows: parseSignIns(new TextDecoder().decode(buf)) }) } catch (e) { setError(errText(e)) }
  }
  const save = () => {
    const chosen = res!.groups.filter((g) => pick.has(g.ip)), leads = findLeads(file!.rows, person.email, pick, leakDate || '0000', facts), pins = tracePins(res!.groups, pick, leads, mine, leakDate || '0000', facts)
    const html = evidenceHtml({ ...f, person: person.email, leak: [...new Set(hits.map((h) => h.source))].join(', '), leakDate, file: file!.name, hash: file!.hash, groups: chosen, demo, map: pins.length ? mapSvg(pins, false) : undefined, trace: [...chosen, ...leads.filter((l) => !pick.has(l.ip))].map((g) => ({ ip: g.ip, about: verdict(facts[g.ip]), owner: facts[g.ip]?.owner ?? '', abuse: facts[g.ip]?.abuse ?? '' })), leads: leads.map((l) => ({ ip: l.ip, place: facts[l.ip]?.place ?? l.rows[0]!.location, times: l.rows.slice(0, 20).map((r) => r.at).join(', '), why: l.why })), changes: changes.map((c) => ({ at: c.at, name: c.asset.name, kind: c.asset.kind, env: c.asset.envName, ip: c.signIn.ip, signIn: c.signIn.at, minutes: c.minutes })), actions: log.filter((l) => l.person === person.email && !l.dryRun && l.demo === demo) })
    saveBlob('police-evidence-pack.html', html, 'text/html'); flash('Evidence pack downloaded')
  }
  const mine = useMemo(() => file?.rows.filter((r) => r.user === person.email.toLowerCase()) ?? [], [file, person])
  return (<>
    <section className="card">
      <h2>Evidence for the police</h2>
      <p>Find where the unknown sign-ins came from, using your own Microsoft logs.</p>
      <p className="bm-note">An IP address shows a network, often a VPN. It does not show who or where the person is. The police can ask the network owner. Do not contact, track or hack back.</p>
      <ol className="bm-note"><li>Open <a href="https://entra.microsoft.com" target="_blank" rel="noreferrer">Microsoft Entra admin center</a>, go to Sign-in logs, last month. Keep all users in it if you can (this helps to find a slip), or filter on {person.email}. Microsoft deletes them after 30 days at most (7 days on the free plan), so do this today.</li><li>Choose Download, JSON (best for the map) or CSV. Keep that file unchanged.</li><li>Open it here. The file stays in this browser.</li></ol>
      <input type="file" accept=".csv,.json,text/csv,application/json" aria-label="Sign-in log CSV" onChange={(e) => void load(e.target.files?.[0])} />
      {demo && <button className="btn sm" onClick={() => void load(new File([sampleSignIns(person, assets, leakDate, lockedAt(log, person.email, demo))], 'sample-sign-ins.csv'))}>Use sample log</button>}
      {error && <div className="banner bm-err" role="alert">{error}</div>}
      {res && (<>
        <p><b>{res.groups.length} address(es) used {leakDate ? `since ${leakDate}` : 'in this file'}.</b> {res.total === 0 ? `This file has no sign-ins for ${person.email}.` : res.baseline ? `Compared with ${res.baseline} earlier sign-in(s).` : 'There are no earlier sign-ins to compare with, so nothing is ticked for you.'} Ask the person before you tick an address as unknown.</p>
        <div className="col">{res.groups.slice(0, 100).map((g) => (
          <div key={g.ip} className="item"><input type="checkbox" aria-label={`${g.ip} is not ours`} checked={pick.has(g.ip)} onChange={() => setPick((p) => { const n = new Set(p); n.has(g.ip) ? n.delete(g.ip) : n.add(g.ip); return n })} />
            <div><div className="name">{g.ip} · {g.locations.join(' / ')}</div><div className="bm-note">{g.reason} {g.ok} worked, {g.failed} failed. {new Date(g.first).toLocaleString()} to {new Date(g.last).toLocaleString()}. <a href={`https://rdap.org/ip/${encodeURIComponent(g.ip)}`} target="_blank" rel="noreferrer">Network owner</a></div></div></div>))}</div>
        <TraceMap backend={backend} demo={demo} can={canIp} all={file!.rows} mine={mine} person={person.email} groups={res.groups} picked={pick} leakDate={leakDate} facts={facts} setFacts={setFacts} contact={f.contact} company={f.company} />
        <h3>Thief timeline</h3>
        {!pick.size ? <p className="bm-note">Tick an unknown address to see what changed right after it signed in.</p> : changes.length ? <><p><b>{changes.length} item(s) changed within 2 hours after an unknown sign-in.</b> Check these first.</p>
          <ol className="bm-time">{changes.slice(0, 50).map((c) => <li key={c.asset.key}><div className="bm-note">{new Date(c.signIn.at).toLocaleString()}: sign-in from {c.signIn.ip} ({c.signIn.location})</div><div><b>{c.minutes} min later:</b> {c.asset.kind} <a href={portalUrl(c.asset)} target="_blank" rel="noreferrer">{c.asset.name}</a> changed in {c.asset.envName}</div></li>)}</ol></> : <p>No item has its last change within 2 hours after the ticked sign-ins.</p>}
        <p className="bm-note">The timing is a lead, not proof. Only the last change of each item is known, so a later edit can hide an earlier one.</p>
        <div className="bm-form"><label>Company<input value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} /></label><label>Contact person and phone<input value={f.contact} onChange={(e) => setF({ ...f, contact: e.target.value })} /></label>
          <label className="wide">What happened, and what was lost<textarea rows={3} value={f.what} onChange={(e) => setF({ ...f, what: e.target.value })} /></label></div>
        <button className="btn primary" disabled={!pick.size} onClick={save}>Download evidence pack ({pick.size} address{pick.size === 1 ? '' : 'es'})</button>
      </>)}
      <p className="bm-note">Report to your local police, or: US <a href="https://www.ic3.gov" target="_blank" rel="noreferrer">ic3.gov</a>, Europe <a href="https://www.europol.europa.eu/report-a-crime/report-cybercrime-online" target="_blank" rel="noreferrer">Europol country list</a>, Australia <a href="https://www.cyber.gov.au/report-and-recover/report" target="_blank" rel="noreferrer">ReportCyber</a>. Personal data may also need a report to your privacy regulator, in the EU and UK within 72 hours.</p>
    </section>
    <CloseCase person={person} hits={hits} leakDate={leakDate} mine={mine} unknown={res?.groups.filter((g) => pick.has(g.ip)).flatMap((g) => g.rows) ?? []} openItems={openItems} log={log} demo={demo} flash={flash} />
  </>)
}

/** Settings for the Power Automate flow that watches when nobody has this app open. */
function AutoAlerts({ me, appUrl, flash, keyed }: { me: Person | null; appUrl: string; flash: (m: string) => void; keyed: boolean }) {
  const [f, setF] = useState(() => store.get('occ.alertflow', { alertTo: '', domains: '', suppliers: '', brands: '', feeds: '', checkPeople: true, notifyEmployee: false, askToLock: false, checkLookalikes: true, checkDarkWeb: true, perMinute: 10, appUrl: '', resultsSite: '' }))
  const [errors, setErrors] = useState<string[]>([])
  useEffect(() => { store.set('occ.alertflow', f) }, [f])
  useEffect(() => { setF((x) => ({ ...x, alertTo: x.alertTo || me?.email || '', domains: x.domains || me?.email.split('@')[1] || '', appUrl: x.appUrl || appUrl })) }, [me, appUrl])
  const settings = (): AlertSettings => ({ alertTo: splitList(f.alertTo), domains: splitList(f.domains).map(cleanDomain), suppliers: splitList(f.suppliers).map(cleanDomain), brands: splitList(f.brands), resultsSite: (f.resultsSite ?? '').trim() || undefined, extraFeeds: splitList(f.feeds), keyless: !keyed, checkPeople: keyed && f.checkPeople, notifyEmployee: keyed && f.checkPeople && f.notifyEmployee, askToLock: keyed && f.checkPeople && !!f.askToLock, checkLookalikes: f.checkLookalikes !== false, checkDarkWeb: f.checkDarkWeb !== false, ownSites: store.get<string[]>(OURS, []), perMinute: f.perMinute, appUrl: f.appUrl.trim() })
  const build = () => {
    const s = settings(), e = checkSettings(s)
    setErrors(e)
    if (e.length) return
    saveBlob('BlastMapBreachWatch.zip', zip(solutionFiles(s)), 'application/zip'); flash('Power Automate solution downloaded')
  }
  const text = (k: 'resultsSite' | 'alertTo' | 'domains' | 'suppliers' | 'brands' | 'feeds' | 'appUrl', label: string, ph: string) => <label>{label}<input value={f[k] ?? ''} placeholder={ph} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  return (
    <section className="card">
      <h2>Automatic alerts with Power Automate</h2>
      <p>A flow checks four times a day, also when this app is closed. It sends email and Teams when it finds something new.</p>
      <div className="bm-form">
        {text('alertTo', 'Who gets the alert', 'you@company.com, security@company.com')}{text('domains', 'Your company domains', 'company.com')}
        {text('suppliers', 'Supplier domains (optional)', 'supplier.com, payroll.com')}{text('brands', 'Brand names to watch in the news (optional)', 'Contoso, Contoso Pay')}
        {text('feeds', 'More RSS feeds, for example Google Alerts (optional)', 'https://…')}{text('appUrl', 'Link to this app (optional)', 'https://apps.powerapps.com/play/…')}{text('resultsSite', 'Private SharePoint site for a results list in Teams (optional)', 'https://company.sharepoint.com/sites/Security')}
        {keyed && <label>Have I Been Pwned requests per minute<input type="number" min={1} value={f.perMinute} onChange={(e) => setF({ ...f, perMinute: +e.target.value })} /></label>}
      </div>
      {keyed && <label className="row bm-check"><input type="checkbox" checked={f.checkPeople} onChange={(e) => setF({ ...f, checkPeople: e.target.checked })} /> Check all staff when a new breach appears (uses your Have I Been Pwned key, sends staff addresses to it)</label>}
      <label className="row bm-check"><input type="checkbox" checked={f.checkLookalikes !== false} onChange={(e) => setF({ ...f, checkLookalikes: e.target.checked })} /> Look once a day for new websites that look like my domain (at 00:10 UTC, and the full list every Monday)</label>
      <label className="row bm-check"><input type="checkbox" checked={f.checkDarkWeb !== false} onChange={(e) => setF({ ...f, checkDarkWeb: e.target.checked })} /> Watch malware logs for stolen logins of my company (through Hudson Rock; sends my domain name to it)</label>
      {keyed && <label className="row bm-check"><input type="checkbox" disabled={!f.checkPeople} checked={f.checkPeople && f.notifyEmployee} onChange={(e) => setF({ ...f, notifyEmployee: e.target.checked })} /> Also email the affected person</label>}
      {keyed && <label className="row bm-check"><input type="checkbox" disabled={!f.checkPeople} checked={f.checkPeople && !!f.askToLock} onChange={(e) => setF({ ...f, askToLock: e.target.checked })} /> Ask me "Lock this login?" when a password leaked. Approve blocks sign-in and ends sessions, and this person's flows may stop. Nothing happens without an answer.</label>}
      {!keyed && <p className="bm-note">This flow needs no key. It watches your own sites and suppliers in the public breach list, malware logs, lookalike websites and news. It does not check staff email addresses one by one, and every report says so.</p>}
      {errors.length > 0 && <div className="banner bm-err" role="alert">{errors.join(' ')}</div>}
      <button className="btn primary" onClick={build} style={{ marginTop: 8 }}>Download the flow</button>
      <ol className="bm-note"><li>In <a href="https://make.powerautomate.com" target="_blank" rel="noreferrer">Power Automate</a>, open Solutions, Import solution, and choose the file.</li><li>Pick or create the connections it asks for.</li><li>Open "Blast Map - Breach watch", turn it on, and run it once.</li></ol>
      <p className="bm-note">Brand mentions come from a public news search and can be false alarms. Power Automate needs a licence that allows the HTTP action (premium) for this flow.</p>
      {splitList(f.brands).length > 0 && <details className="bm-note"><summary>Show the feeds it will read</summary><ul>{splitList(f.brands).flatMap(brandFeeds).map((u) => <li key={u} style={{ overflowWrap: 'anywhere' }}>{u}</li>)}</ul></details>}
    </section>)
}
