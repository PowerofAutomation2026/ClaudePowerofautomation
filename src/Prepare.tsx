import { useEffect, useRef, useState } from 'react'
import { atRisk, parseLeaks } from './blast'
import { NotChecked } from './free'
import type { DrillRow } from './insight'
import { CARD_REPORT, CARD_ROLES, CARD_STEPS, buildRehearsal, cardCritical, cardHtml, cleanName, cleanPhone, rehearsalGaps, rehearsalHtml, rehearsalScore } from './rehearsal'
import type { CardContact, Rehearsal } from './rehearsal'
import { shockHtml, shockLine, shockSteps, supplierShock } from './supplier'
import type { Holder, ShockResult } from './supplier'
import type { Backend, Env } from './types'
import { download, errText } from './util'

const MAX = 10
interface Common { backend: Backend; demo: boolean; envs: Env[]; text: string; busy: string | null; setBusy: (s: string | null) => void }
const agentsOnly = (a: { kind: string; category?: string }) => a.kind !== 'agent' || !a.category || a.category === 'agent' || a.category === 'agentbuilder'
const noEnvs = 'The list of environments is not loaded yet, so this cannot start. Open the Ownership tab and look at the message there.'

/** Breached companies from the public list, compared with the connections of the people in the box. Reads only. */
export function SupplierShock({ backend, demo, envs, text, busy, setBusy, needList, needConns }: Common & { needList?: string; needConns?: string }) {
  const [res, setRes] = useState<ShockResult | null>(null)
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null)
  const stop = useRef(false)
  const emails = parseLeaks(text).rows.map((r) => r.email), need = needList ?? needConns
  const run = async () => {
    if (need) { setMsg({ bad: false, text: need }); return }
    setRes(null); setMsg(null); stop.current = false
    try {
      setBusy('Supplier shock: reading the public list of breaches')
      const list = await backend.recentBreaches!()
      const people: Holder[] = []
      for (const [i, email] of emails.slice(0, MAX).entries()) {
        if (stop.current) break
        setBusy(`Supplier shock: ${email} (${i + 1} of ${Math.min(emails.length, MAX)})`)
        try {
          const p = await backend.resolveUser(email)
          const c = await backend.listConnections!(p, envs, () => { /* shown per person */ })
          const a = await backend.listAssets(p, envs, () => { /* shown per person */ })
          people.push({ email: p.email.toLowerCase(), name: p.name, connections: c.connections, flows: atRisk(a.assets, {}).map((x) => x.name), partial: c.notes.length > 0 || a.notes.some((n) => n.level !== 'info') })
        } catch { people.push({ email, name: email, connections: null, flows: [], partial: true }) }
      }
      const r = supplierShock(list, people); setRes(r)
      setMsg({ bad: false, text: `${r.listed} breaches of the last 24 months compared with ${r.connectors} kind(s) of connection of ${people.length} of ${emails.length} people. ${r.shocks.length ? `${r.shocks.length} possible match(es).` : 'No match. This does not prove that no supplier was breached.'}${emails.length > MAX ? ` One run covers ${MAX} people.` : ''}` })
    } catch (e) { setMsg({ bad: true, text: `NOT checked: ${e instanceof NotChecked ? e.message : errText(e).slice(0, 200)}` }) }
    setBusy(null)
  }
  const mine = busy?.startsWith('Supplier shock')
  return (
    <section className="card">
      <h2>Supplier shock: was a company you connect to breached?</h2>
      <p>Compares the public list of breached companies with the connections of the people in the box above. A stolen key at a supplier can open your flows.</p>
      <p className="bm-note">Reads only. Nothing about you is sent: the list is downloaded and compared here.</p>
      <div className="row"><button className={`btn ${need ? 'need' : 'primary'}`} disabled={!!busy || (!need && (!envs.length || !emails.length))} onClick={run}>Check suppliers</button>
        {mine && <button className="btn" onClick={() => { stop.current = true }}>Stop</button>}
        {res && !busy && <button className="btn" onClick={() => download('supplier-shock.html', shockHtml(res, demo), 'text/html')}>Download page</button>}</div>
      {!need && !busy && (!emails.length || !envs.length) && <p className="bm-note">{!emails.length ? 'Type the email addresses of the people who own flows in the box at the top first.' : noEnvs}</p>}
      <div aria-live="polite">{mine && <p><span className="spin" /> {busy}</p>}
        {msg && (msg.bad ? <p className="bm-err">{msg.text}</p> : <p className={need ? 'bm-why' : 'bm-done'}>{msg.text}</p>)}</div>
      {res && <div className="col">{res.shocks.map((s) => (
        <div key={s.breach.name + s.connector} className="item bm-drill"><div><div className="name">{s.breach.title}</div>
          <div className="bm-note">{shockLine(s)}{s.breach.data.length > 0 && ` Exposed there: ${s.breach.data.join(', ')}.`}</div>
          <div className="bm-note warn">Possible match, not proof: {s.reason}.</div>
          {s.users.map((u) => <div key={u.email} className="bm-note">{u.name} has {u.connections.length} connection(s) to it in {u.envs.join(', ')} and owns {u.flows.length} running flow(s) that may use it{u.flows.length ? `: ${u.flows.slice(0, 4).join(', ')}${u.flows.length > 4 ? ` and ${u.flows.length - 4} more` : ''}` : ''}.</div>)}
          <ol className="bm-note">{shockSteps(s).map((t) => <li key={t}>{t}</li>)}</ol></div>
          <div className="bm-side"><span className="pill bad">check</span></div></div>))}
        {res.unread.map((e) => <p key={e} className="bm-note warn">NOT checked: the connections of {e} could not be read.</p>)}
        {res.partial.length > 0 && <p className="bm-note warn">Some environments could not be read for: {res.partial.join(', ')}.</p>}
        {res.custom.length > 0 && <p className="bm-note">Connectors your company built itself cannot be matched by name: {res.custom.join(', ')}. Check their suppliers by hand.</p>}
        <p className="bm-note">The tool cannot see which flow uses which connection, so it lists the running flows of the connection owner. Breach list: Have I Been Pwned (haveibeenpwned.com), CC BY 4.0.</p></div>}
    </section>)
}

/** A 10-minute practice story with the real items of one person. Reads only, changes nothing, tells nobody. */
export function BreachRehearsal({ backend, demo, envs, text, busy, setBusy, canConns }: Common & { canConns: boolean }) {
  const emails = parseLeaks(text).rows.map((r) => r.email)
  const [who, setWho] = useState('')
  const [r, setR] = useState<Rehearsal | null>(null)
  const [picks, setPicks] = useState<(number | undefined)[]>([])
  const [at, setAt] = useState(0)
  const [err, setErr] = useState<string | null>(null)
  const email = emails.includes(who) ? who : emails[0] ?? ''
  const start = async () => {
    setErr(null); setR(null); setPicks([]); setAt(0); setBusy(`Rehearsal: reading the items of ${email}`)
    try {
      const p = await backend.resolveUser(email)
      const a = await backend.listAssets(p, envs, () => { /* one person */ })
      let conns = null, partial = a.notes.some((n) => n.level !== 'info')
      if (canConns) try { const c = await backend.listConnections!(p, envs, () => { /* one person */ }); conns = c.connections; partial ||= c.notes.length > 0 } catch { partial = true }
      setR(buildRehearsal(p, a.assets.filter(agentsOnly), conns, partial))
    } catch (e) { setErr(`The rehearsal could not start: ${errText(e).slice(0, 200)}`) }
    setBusy(null)
  }
  const s = r?.steps[at], done = !!r && at >= r.steps.length, pick = picks[at]
  return (
    <section className="card">
      <h2>Breach rehearsal: practice for 10 minutes</h2>
      <p>A short story in 5 steps, told with the real flows and agents of one person. You decide at each step and see why.</p>
      <p className="bm-note">Reads only. Nothing is changed and nobody is told.</p>
      {!r && <div className="row">
        {emails.length > 1 && <select aria-label="Person for the rehearsal" value={email} disabled={!!busy} onChange={(e) => setWho(e.target.value)} style={{ maxWidth: 280 }}>{emails.slice(0, 50).map((e) => <option key={e}>{e}</option>)}</select>}
        <button className="btn primary" disabled={!!busy || !envs.length || !email} onClick={start}>Start rehearsal</button></div>}
      {!r && !busy && (!email || !envs.length) && <p className="bm-note">{!email ? 'Type the email address of one person in the box at the top first.' : noEnvs}</p>}
      <div aria-live="polite">{busy?.startsWith('Rehearsal') && <p><span className="spin" /> {busy}</p>}{err && <p className="bm-err">{err}</p>}</div>
      {r && <div className="bm-rehearse" aria-live="polite">
        <p className="bm-warn"><b>REHEARSAL.</b> This is a practice with {r.person.name}. Nothing here happened.</p>
        {s && <>
          <h3>Step {at + 1} of {r.steps.length}: {s.title}</h3>
          <p>{s.story}</p><p><b>{s.ask}</b></p>
          <div className="col">{s.options.map((o, i) => <button key={o} className={`btn bm-opt${pick === undefined ? '' : i === s.right ? ' good' : i === pick ? ' bad' : ''}`} disabled={pick !== undefined} onClick={() => setPicks((x) => { const y = [...x]; y[at] = i; return y })}>{o}</button>)}</div>
          {pick !== undefined && <><p className="bm-done"><b>{pick === s.right ? 'Right.' : 'Not the best choice.'}</b> {s.why}</p>
            <button className="btn primary" onClick={() => setAt(at + 1)}>{at + 1 < r.steps.length ? 'Next step' : 'Show the result'}</button></>}</>}
        {done && <>
          <h3>Result: {rehearsalScore(r, picks)} of {r.steps.length}</h3>
          {rehearsalGaps(r, picks).length > 0 ? <><p><b>Gaps to close:</b></p><ul>{rehearsalGaps(r, picks).map((g) => <li key={g}>{g}</li>)}</ul></> : <p>No gap was found. Try it with another person.</p>}
          <div className="row"><button className="btn primary" onClick={() => download('breach-rehearsal.html', rehearsalHtml(r, picks, demo), 'text/html')}>Download one page</button>
            <button className="btn" onClick={() => { setR(null); setPicks([]); setAt(0) }}>New rehearsal</button></div></>}
        {!done && <button className="btn sm" onClick={() => { setR(null); setPicks([]); setAt(0) }}>Stop the rehearsal</button>}</div>}
    </section>)
}

interface Saved { company: string; contacts: CardContact[]; office: string; backups: Record<string, string> }
const EMPTY = (): Saved => ({ company: '', contacts: CARD_ROLES.map((role) => ({ role, name: '', phone: '' })), office: '', backups: {} })
/** One page for the wall: who to call and the first steps. What is typed stays in this browser only. */
export function EmergencyCard({ demo, drill }: { demo: boolean; drill: DrillRow[] }) {
  const key = `occ.card.${demo ? 'demo' : 'live'}`
  const [c, setC] = useState<Saved>(EMPTY)
  const [note, setNote] = useState<string | null>(null)
  useEffect(() => {
    try { const x = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Saved> | null; if (x && Array.isArray(x.contacts)) setC({ ...EMPTY(), ...x, contacts: CARD_ROLES.map((role, i) => ({ role, name: cleanName(String(x.contacts![i]?.name ?? '')), phone: cleanPhone(String(x.contacts![i]?.phone ?? '')) })) }) } catch { /* start empty */ }
  }, [key])
  const save = (n: Saved) => { setC(n); setNote(null); try { localStorage.setItem(key, JSON.stringify(n)) } catch { /* ignore */ } }
  const contact = (i: number, f: 'name' | 'phone', v: string) => save({ ...c, contacts: c.contacts.map((x, k) => (k === i ? { ...x, [f]: f === 'phone' ? cleanPhone(v) : cleanName(v) } : x)) })
  const critical = cardCritical(drill, c.backups)
  return (
    <section className="card">
      <h2>Emergency card: one page for the wall</h2>
      <p>When a login leaks, nobody wants to search. This page says who to call and what to do first. Print it: it must work when computers do not.</p>
      <p className="bm-note">What you type stays in this browser only. It is not sent anywhere. Never type a password here.</p>
      <div className="col">
        <div className="row"><label className="bm-note bm-role" htmlFor="card-co">Company</label><input id="card-co" value={c.company} maxLength={60} onChange={(e) => save({ ...c, company: cleanName(e.target.value) })} style={{ maxWidth: 260 }} /></div>
        {c.contacts.map((x, i) => <div key={x.role} className="row"><span className="bm-note bm-role">{x.role}</span>
          <input aria-label={`${x.role}: name`} placeholder="Name" value={x.name} maxLength={60} onChange={(e) => contact(i, 'name', e.target.value)} style={{ maxWidth: 220 }} />
          <input aria-label={`${x.role}: phone`} placeholder="Phone" inputMode="tel" value={x.phone} maxLength={30} onChange={(e) => contact(i, 'phone', e.target.value)} style={{ maxWidth: 180 }} /></div>)}
        <div className="row"><label className="bm-note bm-role" htmlFor="card-office">Your reporting office</label><input id="card-office" placeholder="Name and web address, if you know it" value={c.office} maxLength={60} onChange={(e) => save({ ...c, office: cleanName(e.target.value) })} style={{ maxWidth: 400 }} /></div>
      </div>
      <h3>What must not stop</h3>
      {critical.length ? <div className="col">{critical.map((x, i) => { const email = drill.filter((r) => !r.error && r.flows.length)[i]!.email; return <div key={email} className="row"><span className="bm-note" style={{ flex: '1 1 260px' }}><b>{x.name}</b>: {x.flows.join(', ')}</span>
        <input aria-label={`Backup owner for ${x.name}`} placeholder="Backup owner" value={x.backup} maxLength={60} onChange={(e) => save({ ...c, backups: { ...c.backups, [email]: cleanName(e.target.value) } })} style={{ maxWidth: 220 }} /></div> })}</div>
        : <p className="bm-note">Run the fire drill above first. Then the people with the most running flows appear here. The card also works without them.</p>}
      <details className="bm-note"><summary>The 6 steps and the places to report that are printed on the card</summary>
        <ol>{CARD_STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
        <ul>{CARD_REPORT.map((r) => <li key={r.url}>{r.where}: {r.name}, <a href={r.url} target="_blank" rel="noreferrer">{r.url}</a></li>)}</ul>
        <p>Only official web addresses are listed. Phone numbers differ by country, so type the ones you trust above.</p></details>
      <div className="row"><button className="btn primary" onClick={() => { download('emergency-card.html', cardHtml({ company: c.company, contacts: c.contacts, office: c.office, critical, demo }), 'text/html'); setNote('The card is downloaded. Open the file and print it (Ctrl+P).') }}>Download the card</button>
        <button className="btn" onClick={() => { save(EMPTY()); setNote('All fields are empty again.') }}>Clear all fields</button></div>
      <div aria-live="polite">{note && <p className="bm-done">{note}</p>}</div>
    </section>)
}
