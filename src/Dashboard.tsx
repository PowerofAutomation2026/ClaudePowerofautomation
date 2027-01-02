import { useEffect, useMemo, useRef, useState } from 'react'
import { known, liveRows, parts, readWatch, refresh, savedExtras, seenPeople } from './live-dash'
import type { Cache, Watch } from './live-dash'
import { OURS } from './BrandGuard'
import { advice, buildDash, newsAdvice, score, TOPIC_NAMES } from './results'
import type { Finding, ResultRow, Service, TopicKind } from './results'
import type { Backend } from './types'
import { ago, errText } from './util'

const time = (x: string) => new Date(x).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
const get = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T ?? d } catch { return d } }
const put = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* full or blocked: the page still works */ } }
type Form = { domains: string; suppliers: string; brands: string }
const Out = ({ href, children }: { href: string; children: React.ReactNode }) => (href ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <>{children}</>)

function List({ title, items, empty, known, note }: { title: string; items: Finding[]; empty: string; known: boolean; note?: string }) {
  return <section className="card"><h2>{title} <span className="pill mut">{known ? items.length : '?'}</span></h2>{note && <p className="bm-note">{note}</p>}
    {items.length ? <ul className="ds-list">{items.slice(0, 50).map((x) => <li key={x.text}>{x.link ? <Out href={x.link}>{x.text}</Out> : x.text}</li>)}</ul> : <p className="bm-note">{known ? empty : 'Not checked yet.'}</p>}</section>
}
function World({ title, items, note }: { title: string; items: Service[]; note: string }) {
  return <section className="card"><h2>{title}</h2><p className="bm-note">{note}</p>
    {items.length ? <ul className="ds-list">{items.map((x) => <li key={x.name + x.date}><b>{x.name}</b> <span className="bm-note">{x.date}</span><br />{x.text}</li>)}</ul> : <p className="bm-note">Loading, or not checked yet.</p>}</section>
}

/** One live page: the app asks the public sources itself while it is open. Results that the optional alert flow saved are added. */
export default function Dashboard({ backend, demo, onOpenPerson, onCheckPeople }: { backend: Backend; demo: boolean; onOpenPerson: (email: string) => void; onCheckPeople: () => void }) {
  const live = !!backend.blastFeatures?.().live, savedReady = !!backend.readResults && backend.resultsReady?.() !== false
  const [form, setForm] = useState<Form>(() => demo ? { domains: 'contoso.com', suppliers: 'payroll.example', brands: 'Contoso' } : get<Form | null>('occ.watch', null) ?? (({ domains = '', suppliers = '', brands = '' }: Partial<Form>) => ({ domains, suppliers, brands }))(get<Partial<Form>>('occ.alertflow', {})))
  const [started, setStarted] = useState(() => demo || !!get('occ.watch', null)), [edit, setEdit] = useState(() => !started), [errors, setErrors] = useState<string[]>([])
  const [watch, setWatch] = useState<Watch>(() => (started ? readWatch(form, demo ? ['contoso.net'] : get(OURS, [])).watch : { domains: [], suppliers: [], brands: [], ours: [] }))
  const [cache, setCache] = useState<Cache>(() => (demo ? {} : get('occ.dash', {}))), cacheRef = useRef(cache)
  const [doing, setDoing] = useState<string | null>('Starting'), [saved, setSaved] = useState<ResultRow[]>([]), [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<TopicKind>('azure'), now = useRef<() => void>(() => undefined)
  useEffect(() => {
    if (demo) return
    void backend.whoAmI?.().then(({ me }) => { const d = me?.email.split('@')[1]; if (d) setForm((f) => ({ ...f, domains: f.domains || d, brands: f.brands || d.split('.')[0]! })) }).catch(() => undefined)
  }, [backend, demo])
  useEffect(() => {
    let stop = false, busy = false
    const round = async (force = false) => {
      // A hidden tab asks nothing. It catches up when you come back.
      if (stop || busy || (document.hidden && !force)) return
      busy = true; if (force) setDoing('Starting')
      if (savedReady) await backend.readResults!().then((r) => { if (!stop) { setSaved(r); setError(null) } }, (e) => { if (!stop) setError(errText(e)) })
      if (live && !stop) await refresh(backend, watch, cacheRef.current, { force, stop: () => stop, onStart: setDoing, wait: demo ? async () => undefined : undefined, onPart: (k, e) => { cacheRef.current = { ...cacheRef.current, [k]: e }; setCache(cacheRef.current) } })
      if (!stop) { setDoing(null); if (!demo) { const keep = new Set(parts(watch).map((p) => p.key)); put('occ.dash', Object.fromEntries(Object.entries(cacheRef.current).filter(([k]) => keep.has(k)))) } }
      busy = false
    }
    now.current = () => void round(true)
    void round(); const t = setInterval(() => void round(), 60e3), back = () => void round()
    document.addEventListener('visibilitychange', back)
    return () => { stop = true; clearInterval(t); document.removeEventListener('visibilitychange', back) }
  }, [backend, demo, live, savedReady, watch])
  const start = () => { const r = readWatch(form, demo ? ['contoso.net'] : get(OURS, [])); setErrors(r.errors); if (r.errors.length) return; if (!demo) put('occ.watch', form); setWatch(r.watch); setStarted(true); setEdit(false) }

  const people0 = seenPeople(demo), d = useMemo(() => buildDash(live ? [...liveRows(cache, watch), ...savedExtras(saved), ...seenPeople(demo).rows] : saved), [live, cache, watch, saved, demo, people0.checked])
  const people = [...new Map(d.people.map((p) => [p.email, d.people.filter((x) => x.email === p.email)])).entries()]
  const all = !live && !!d.lastCheck, k0 = known(cache, watch, people0.checked > 0 || people.length > 0), k = all ? { people: true, sites: true, dark: true, fakes: true, mentions: true, holes: true } : k0
  const topic = d.topics.find((t) => t.kind === tab)!, attacked = [...new Map(d.topics.flatMap((t) => t.vulns).filter((v) => v.type === 'kev').map((v) => [v.id, v])).values()]

  if (!live && !savedReady) return <div className="bm ds"><section className="card"><h2>The live dashboard is not connected yet</h2>
    <p>It needs the newest version of the connector "Blast Map Free Checks". Next step: run the deploy script again. It needs no key, no flow and no SharePoint site.</p></section></div>

  const tile = (n: number, label: string, bad: boolean, ok: boolean) => <div className={`card ds-tile${ok && n && bad ? ' bad' : ''}`}><b>{ok ? n : '?'}</b><span>{label}{ok ? '' : ' (not checked yet)'}</span></div>
  const field = (key: keyof Form, label: string, ph: string) => <label>{label}<input value={form[key]} placeholder={ph} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>
  return <div className="bm ds">
    <section className="card"><div className="ds-head"><div><h2>{live && <span className={`ds-dot${doing ? ' on' : ''}`} aria-hidden />}{live ? 'Live security dashboard' : 'Security dashboard'}</h2>
      <p className={`bm-note${!live && d.old ? ' warn' : ''}`}>{d.lastCheck ? `${!live && d.old ? 'WARNING, OLD RESULTS. ' : ''}Last answer: ${time(d.lastCheck)}.` : 'Loading the first results…'}{live && ' Checks by itself while this page is open.'}</p></div>
      <button className="btn" disabled={!!doing} onClick={() => now.current()}>{doing ? 'Checking…' : 'Check now'}</button></div>
      <p className="bm-note ds-doing" aria-live="off">{doing ? <><span className="spin" /> {doing}</> : live ? 'Up to date. News is asked every 5 minutes, breach lists every 30 minutes, new holes every hour, malware logs and lookalike websites every 6 hours.' : ''}</p>
      {error && <div className="banner bm-err" role="alert">The saved results of the alert flow could not be read: {error}</div>}
      {live && (edit ? <div className="ds-watch"><h3>{started ? 'What to watch' : 'Watch your own company too'}</h3>
        <div className="bm-form">{field('domains', 'Your company domains', 'company.com')}{field('brands', 'Your brand names', 'Contoso')}{field('suppliers', 'Supplier domains (optional)', 'supplier.com, payroll.com')}</div>
        <p className="bm-note">When you press the button, your domain names go to Hudson Rock, names that look like your domain go to Google DNS, and your brand names go to Google News. No staff address is sent.</p>
        {errors.length > 0 && <div className="banner bm-err" role="alert">{errors.join(' ')}</div>}
        <div className="row"><button className="btn primary" disabled={!form.domains.trim() && !form.brands.trim()} onClick={start}>{started ? 'Save' : 'Start watching'}</button>{started && <button className="btn" onClick={() => setEdit(false)}>Cancel</button>}</div></div>
        : <p className="bm-note">Watching: {[...watch.domains, ...watch.brands, ...watch.suppliers].join(', ')} <button className="btn sm" onClick={() => setEdit(true)}>Change</button></p>)}
      {d.unchecked.length > 0 && <details><summary className="bm-note warn">{d.unchecked.length} part(s) gave no clear answer last time</summary><ul className="bm-note">{d.unchecked.map((x) => <li key={x}>{x}</li>)}</ul></details>}
      <div className="ds-tiles">{tile(people.length, 'people in known leaks', true, k.people)}{tile(d.sites.length, 'own or supplier sites leaked', true, k.sites)}{tile(d.dark.length, 'malware log findings', true, k.dark)}{tile(d.fakes.length, 'possible fake sites and accounts', true, k.fakes)}{tile(d.mentions.length, 'brand mentions', false, k.mentions)}{tile(attacked.length, 'Azure, AWS and AI holes used by attackers', false, k.holes)}</div>
      <p className="bm-note">A zero does not prove that you are safe. It means that these sources showed nothing.</p>
    </section>

    <section className="card tw"><h2>Breached people <span className="pill mut">{k.people ? people.length : '?'}</span></h2>
      {people.length ? <table className="bm-table"><thead><tr><th>Person</th><th>Leak and first step</th><th>Found</th><th></th></tr></thead><tbody>{people.slice(0, 100).map(([email, f]) => <tr key={email}><td>{email}</td><td>{f.map((x) => <div key={x.text}>{x.text}</div>)}</td><td>{ago(f[0]!.when)}</td><td><button className="btn sm" onClick={() => onOpenPerson(email)}>Open in Blast Map</button></td></tr>)}</tbody></table> : <p className="bm-note">{k.people ? `None of the ${people0.checked || ''} checked people is in a known leak.`.replace('  ', ' ') : 'Nobody checked yet.'}</p>}
      {live && <p className="row"><button className="btn sm" onClick={onCheckPeople}>Check people in Blast Map</button><span className="bm-note">This part is not automatic: the free breach service allows only a few checks an hour. People you check there show up here until you close the app.</span></p>}
    </section>
    <div className="ds-grid">
      <List title="Own and supplier sites" items={d.sites} empty="Not in the public breach list of the last 24 months." known={k.sites} />
      <List title="Dark web: malware logs" items={d.dark} empty="No stolen logins listed for your domains." known={k.dark} note="Counts of infected computers, not names. Clean the computers first, then change passwords." />
      <List title="Fake websites and social media" items={d.fakes} empty="Nothing found." known={k.fakes} note="Registered does not mean fake: it can be yours. Mark your own sites with Ours in Blast Map. Social networks cannot be searched by themselves without a key: use the links in Blast Map." />
      <List title="Brand mentions" items={d.mentions} empty="Nothing found." known={k.mentions} note="Public news of the last 30 days. Many are false alarms." />
    </div>

    <section className="card"><h2>Azure, AWS and AI: breaches and holes</h2><p className="bm-note">News for everybody, not findings about your company. {topic.updated ? `Updated ${time(topic.updated)}.` : 'Loading…'}</p>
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
