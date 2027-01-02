import { useCallback, useEffect, useMemo, useState } from 'react'
import { advice, buildDash, newsAdvice, score, TOPIC_NAMES } from './results'
import type { Finding, ResultRow, Service, TopicKind } from './results'
import type { Backend } from './types'
import { ago, errText } from './util'

const time = (x: string) => new Date(x).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const Out = ({ href, children }: { href: string; children: React.ReactNode }) => (href ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <>{children}</>)

function List({ title, items, empty, known, note }: { title: string; items: Finding[]; empty: string; known: boolean; note?: string }) {
  return <section className="card"><h2>{title} <span className="pill mut">{items.length}</span></h2>{note && <p className="bm-note">{note}</p>}
    {items.length ? <ul className="ds-list">{items.slice(0, 50).map((x) => <li key={x.text}>{x.text} <span className="bm-note">{ago(x.when)}</span></li>)}</ul> : <p className="bm-note">{known ? empty : 'Not checked yet.'}</p>}</section>
}
function World({ title, items, note }: { title: string; items: Service[]; note: string }) {
  return <section className="card"><h2>{title}</h2><p className="bm-note">{note}</p>
    {items.length ? <ul className="ds-list">{items.map((x) => <li key={x.name + x.date}><b>{x.name}</b> <span className="bm-note">{x.date}</span><br />{x.text}</li>)}</ul> : <p className="bm-note">No data saved yet.</p>}</section>
}

/** One page with everything the daily checks found: staff, dark web, fakes, and the Azure, AWS and AI breach news. */
export default function Dashboard({ backend, onOpenPerson }: { backend: Backend; onOpenPerson: (email: string) => void }) {
  const [rows, setRows] = useState<ResultRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [tab, setTab] = useState<TopicKind>('azure')
  const ready = !!backend.readResults && backend.resultsReady?.() !== false
  const load = useCallback(async () => {
    if (!ready) return
    setBusy(true); setError(null)
    try { setRows(await backend.readResults!()) } catch (e) { setError(errText(e)) } finally { setBusy(false) }
  }, [backend, ready])
  useEffect(() => { void load(); const t = setInterval(() => void load(), 30 * 60e3); return () => clearInterval(t) }, [load])
  const d = useMemo(() => buildDash(rows ?? []), [rows])
  const topic = d.topics.find((t) => t.kind === tab)!, known = !!d.lastCheck
  const attacked = d.topics.flatMap((t) => t.vulns).filter((v) => v.type === 'kev')
  const people = [...new Map(d.people.map((p) => [p.email, d.people.filter((x) => x.email === p.email)])).entries()]

  if (!ready) return <div className="bm ds"><section className="card"><h2>Connect the dashboard</h2>
    <p>The dashboard shows what the Power Automate alert flow saves in a SharePoint list. That list is not connected yet.</p>
    <ol className="bm-note"><li>Run the deploy script with <code>-ResultsSite</code> and the address of a private SharePoint site.</li><li>Turn on the flow <b>Blast Map - Breach watch</b> and run it once. It makes the list.</li><li>Run the same deploy command again. It connects the list to this page.</li></ol>
    <p className="bm-note">To see an example now, switch to Demo mode.</p></section></div>

  const tile = (n: number, label: string, bad: boolean) => <div className={`card ds-tile${known && n && bad ? ' bad' : ''}`}><b>{known ? n : '?'}</b><span>{label}</span></div>
  return <div className="bm ds">
    <section className="card"><div className="ds-head"><div><h2>Security dashboard</h2>
      <p className={`bm-note${d.old ? ' warn' : ''}`}>{rows === null ? (error ? 'Could not load.' : 'Loading…') : !d.lastCheck ? 'NOT CHECKED YET. Turn on the flow "Blast Map - Breach watch" and run it once.' : `${d.old ? 'WARNING, OLD RESULTS. Look at the flow in Power Automate. ' : ''}Last check: ${time(d.lastCheck)}. Findings of the last 30 days.`}</p></div>
      <button className="btn" disabled={busy} onClick={() => void load()}>{busy ? 'Loading…' : 'Refresh'}</button></div>
      {error && <div className="banner bm-err" role="alert">The results could not be read, so this page may be out of date: {error}</div>}
      {d.unchecked.length > 0 && <details open><summary className="bm-note warn">{d.unchecked.length} part(s) were not checked last time</summary><ul className="bm-note">{d.unchecked.map((x) => <li key={x}>{x}</li>)}</ul></details>}
      <div className="ds-tiles">{tile(people.length, 'people in new leaks', true)}{tile(d.sites.length, 'own or supplier sites leaked', true)}{tile(d.dark.length, 'dark web findings', true)}{tile(d.fakes.length, 'possible fake sites and accounts', true)}{tile(d.mentions.length, 'brand mentions', false)}{tile(attacked.length, 'Azure, AWS and AI holes used by attackers', false)}</div>
      <p className="bm-note">A zero does not prove that you are safe. It means that these sources showed nothing new.</p>
    </section>

    <section className="card tw"><h2>Breached people <span className="pill mut">{people.length}</span></h2>
      {people.length ? <table className="bm-table"><thead><tr><th>Person</th><th>Leak and first step</th><th>Found</th><th></th></tr></thead><tbody>{people.slice(0, 100).map(([email, f]) => <tr key={email}><td>{email}</td><td>{f.map((x) => <div key={x.text}>{x.text}</div>)}</td><td>{ago(f[0]!.when)}</td><td><button className="btn sm" onClick={() => onOpenPerson(email)}>Open in Blast Map</button></td></tr>)}</tbody></table> : <p className="bm-note">{known ? 'Nobody in a new leak in the last 30 days. For older leaks, use "Check whole domain" in Blast Map.' : 'Not checked yet.'}</p>}
    </section>
    <div className="ds-grid">
      <List title="Own and supplier sites" items={d.sites} empty="Nothing new." known={known} />
      <List title="Dark web" items={d.dark} empty="Nothing new on the trackers." known={known} note="Trackers can mix up companies with similar names, so check first." />
      <List title="Fake websites and social media" items={d.fakes} empty="Nothing new." known={known} note="Can be your own page. Do not open fakes on a work computer." />
      <List title="Brand mentions" items={d.mentions} empty="Nothing new." known={known} note="From a public news search. Many are false alarms." />
    </div>

    <section className="card"><h2>Azure, AWS and AI: breaches and holes</h2><p className="bm-note">News for everybody, not findings about your company. {topic.updated ? `Updated ${time(topic.updated)}.` : 'No data saved yet.'}</p>
      <div className="seg">{d.topics.map((t) => <button key={t.kind} className={tab === t.kind ? 'on' : ''} aria-pressed={tab === t.kind} onClick={() => setTab(t.kind)}>{TOPIC_NAMES[t.kind]} ({t.vulns.length + t.news.length})</button>)}</div>
      <h3>Known holes (vulnerabilities)</h3>
      {topic.vulns.length ? <div className="ds-cards">{topic.vulns.map((v) => <details key={v.id} className="ds-v"><summary><b>{v.name || (v.text.length > 110 ? `${v.text.slice(0, 109)}…` : v.text) || v.id}</b><span>{v.type === 'kev' && <span className="pill bad">used by attackers</span>} <span className={`pill ${(v.score ?? 0) >= 9 ? 'bad' : (v.score ?? 0) >= 7 ? 'warn' : 'mut'}`}>{score(v)}</span></span></summary>
        <p>{v.text || 'No description.'}</p><p><b>What to do:</b> {advice(v.name, v.text)}</p>{v.fix && <p className="bm-note"><b>Official text from CISA:</b> {v.fix}</p>}<p><Out href={v.link}>{v.id}: full details</Out>{v.date && <span className="bm-note"> added {v.date}</span>}</p></details>)}</div>
        : <p className="bm-note">{topic.updated ? 'None in the lists right now.' : 'Not checked yet.'}</p>}
      <h3>Breach news of the last 7 days</h3>
      {topic.news.length ? <ul className="ds-list">{topic.news.map((n) => <li key={n.link + n.title}><Out href={n.link}>{n.title}</Out> <span className="bm-note">{n.date}</span><br /><span className="bm-note">If it concerns you: {newsAdvice(n.title)}</span></li>)}</ul> : <p className="bm-note">{topic.updated ? 'No news found.' : 'Not checked yet.'}</p>}
    </section>
    <div className="ds-grid">
      <World title="Biggest newly listed breaches" items={d.services} note="Services added to Have I Been Pwned in the last 90 days. Did your staff use one of them?" />
      {d.gangs.length > 0 && <World title="Newest on ransomware leak sites" items={d.gangs} note="Companies that gangs claim to have attacked. Claims are not proof. The list does not say if they used Azure or AWS. Source: ransomware.live." />}
    </div>
    <p className="bm-note ds-src">Sources: breach list from <Out href="https://haveibeenpwned.com">Have I Been Pwned</Out> (CC BY 4.0). Holes used by attackers from the CISA KEV list (public domain, CC0). Scores and descriptions from the NVD: this product uses data from the NVD API but is not endorsed or certified by the NVD. Malware-log counts from Hudson Rock. News links from Google News. Each source can be wrong or late.</p>
  </div>
}
