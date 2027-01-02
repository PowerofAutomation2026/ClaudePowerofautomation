import { useEffect, useMemo, useRef, useState } from 'react'
import { AT_ONCE, known, liveRows, parts, readWatch, refresh, savedExtras, seenPeople, SOURCE_NAMES, SOURCES, sourceStates } from './live-dash'
import type { Cache, Mode, Round, Source, SourcesOn, Watch } from './live-dash'
import { OURS } from './BrandGuard'
import { advice, buildDash, newsAdvice, score, TOPIC_NAMES } from './results'
import type { Finding, ResultRow, Service, TopicKind } from './results'
import type { Backend } from './types'
import { ago, errText } from './util'

const mins = (ms: number) => (ms >= 36e5 ? `${ms / 36e5} hour${ms === 36e5 ? '' : 's'}` : `${ms / 6e4} minute${ms === 6e4 ? '' : 's'}`)
const clock = (x: number) => new Date(x).toLocaleTimeString()
const since = (x: number) => { const m = Math.floor((Date.now() - x) / 6e4); return m < 1 ? 'less than a minute ago' : m < 60 ? `${m} minute${m === 1 ? '' : 's'} ago` : m < 2880 ? `${Math.floor(m / 60)} hour${m < 120 ? '' : 's'} ago` : ago(new Date(x).toISOString()) }
const time = (x: string) => new Date(x).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
const get = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T ?? d } catch { return d } }
const put = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* full or blocked: the page still works */ } }
type Form = { domains: string; suppliers: string; brands: string }
const Out = ({ href, children }: { href: string; children: React.ReactNode }) => (href ? <a href={href} target="_blank" rel="noreferrer noopener">{children}</a> : <>{children}</>)

function List({ title, items, empty, known, note, off }: { title: string; items: Finding[]; empty: string; known: boolean; note?: string; off?: boolean }) {
  return <section className="card"><h2>{title} <span className="pill mut">{known ? items.length : '?'}</span></h2>{note && <p className="bm-note">{note}</p>}
    {items.length ? <ul className="ds-list">{items.slice(0, 50).map((x) => <li key={x.text}>{x.link ? <Out href={x.link}>{x.text}</Out> : x.text}</li>)}</ul> : <p className="bm-note">{known ? empty : off ? 'Not connected. See the note at the top.' : 'Not checked yet.'}</p>}</section>
}
function World({ title, items, note }: { title: string; items: Service[]; note: string }) {
  return <section className="card"><h2>{title}</h2><p className="bm-note">{note}</p>
    {items.length ? <ul className="ds-list">{items.map((x) => <li key={x.name + x.date}><b>{x.name}</b> <span className="bm-note">{x.date}</span><br />{x.text}</li>)}</ul> : <p className="bm-note">Loading, or not checked yet.</p>}</section>
}

/** One live page: the app asks the public sources itself while it is open. Results that the optional alert flow saved are added. */
export default function Dashboard({ backend, demo, onOpenPerson, onCheckPeople }: { backend: Backend; demo: boolean; onOpenPerson: (email: string) => void; onCheckPeople: () => void }) {
  // Which sources this build can reach. An older copy of the connector has only some of them: those are shown, the others are named.
  const on = useMemo<SourcesOn>(() => backend.liveSources?.() ?? Object.fromEntries(SOURCES.map((s) => [s, !!backend.blastFeatures?.().live])), [backend])
  const off = SOURCES.filter((s) => on[s] === false), live = off.length < SOURCES.length, savedReady = !!backend.readResults && backend.resultsReady?.() !== false
  const [form, setForm] = useState<Form>(() => demo ? { domains: 'contoso.com', suppliers: 'payroll.example', brands: 'Contoso' } : get<Form | null>('occ.watch', null) ?? (({ domains = '', suppliers = '', brands = '' }: Partial<Form>) => ({ domains, suppliers, brands }))(get<Partial<Form>>('occ.alertflow', {})))
  const [started, setStarted] = useState(() => demo || !!get('occ.watch', null)), [edit, setEdit] = useState(() => !started), [errors, setErrors] = useState<string[]>([])
  const [watch, setWatch] = useState<Watch>(() => (started ? readWatch(form, demo ? ['contoso.net'] : get(OURS, [])).watch : { domains: [], suppliers: [], brands: [], ours: [] }))
  const [cache, setCache] = useState<Cache>(() => (demo ? {} : get('occ.dash', {}))), cacheRef = useRef(cache)
  const [doing, setDoing] = useState<string | null>('Starting'), [saved, setSaved] = useState<ResultRow[]>([]), [error, setError] = useState<string | null>(null)
  const [tab, setTab] = useState<TopicKind>('azure'), now = useRef<() => void>(() => undefined), [last, setLast] = useState<(Round & { at: number }) | null>(null)
  // The "minutes ago" texts move on while nothing else changes.
  const [, setTick] = useState(0)
  useEffect(() => { const t = setInterval(() => setTick((x) => x + 1), 30e3); return () => clearInterval(t) }, [])
  useEffect(() => {
    if (demo) return
    void backend.whoAmI?.().then(({ me }) => { const d = me?.email.split('@')[1]; if (d) setForm((f) => ({ ...f, domains: f.domains || d, brands: f.brands || d.split('.')[0]! })) }).catch(() => undefined)
  }, [backend, demo])
  useEffect(() => {
    let stop = false, busy = false
    const round = async (mode: Mode) => {
      // A hidden tab asks nothing. It catches up when you come back.
      if (stop || busy || (document.hidden && mode !== 'click')) return
      busy = true; if (mode === 'click') setDoing('Starting')
      if (savedReady) await backend.readResults!().then((r) => { if (!stop) { setSaved(r); setError(null) } }, (e) => { if (!stop) setError(errText(e)) })
      if (live && !stop) await refresh(backend, watch, cacheRef.current, { mode, on, stop: () => stop, onStart: (name, i, n) => setDoing(`Asking ${i} of ${n}: ${name}${/NVD/.test(name) && i > 1 ? ' (the NVD allows one question every 7 seconds)' : ''}`), wait: demo ? async () => undefined : undefined,
        onPart: (k, e) => { cacheRef.current = { ...cacheRef.current, [k]: e }; setCache(cacheRef.current) }, onDone: (r) => { if (!stop && (mode === 'click' || r.asked)) setLast({ ...r, at: Date.now() }) } })
      if (!stop) { setDoing(null); if (!demo) { const keep = new Set(parts(watch).map((p) => p.key)); put('occ.dash', Object.fromEntries(Object.entries(cacheRef.current).filter(([k]) => keep.has(k)))) } }
      busy = false
    }
    now.current = () => void round('click')
    // On opening, and when you come back to the tab, the fast sources are asked at once.
    void round('open'); const t = setInterval(() => void round('auto'), 60e3), back = () => void round('open')
    document.addEventListener('visibilitychange', back)
    return () => { stop = true; clearInterval(t); document.removeEventListener('visibilitychange', back) }
  }, [backend, demo, live, on, savedReady, watch])
  const start = () => { const r = readWatch(form, demo ? ['contoso.net'] : get(OURS, [])); setErrors(r.errors); if (r.errors.length) return; if (!demo) put('occ.watch', form); setWatch(r.watch); setStarted(true); setEdit(false) }

  const people0 = seenPeople(demo), d = useMemo(() => buildDash(live ? [...liveRows(cache, watch, on), ...savedExtras(saved), ...seenPeople(demo).rows] : saved), [live, cache, watch, on, saved, demo, people0.checked])
  const people = [...new Map(d.people.map((p) => [p.email, d.people.filter((x) => x.email === p.email)])).entries()]
  const all = !live && !!d.lastCheck, k0 = known(cache, watch, people0.checked > 0 || people.length > 0), k = all ? { people: true, sites: true, dark: true, fakes: true, mentions: true, holes: true } : k0
  const topic = d.topics.find((t) => t.kind === tab)!, attacked = [...new Map(d.topics.flatMap((t) => t.vulns).filter((v) => v.type === 'kev').map((v) => [v.id, v])).values()]

  const noTopic = live && on.news === false && on.attacked === false && on.holes === false
  const names = (x: Source[]) => x.map((s) => SOURCE_NAMES[s]).join(', ')
  if (!live && !savedReady) return <div className="bm ds"><section className="card"><h2>The live dashboard is not connected yet</h2>
    <p>Missing in this app: {names(off)}.</p>
    <p>Why: the connector "Blast Map Free Checks" is not in this app, or the app got an old copy of it when it was published.</p>
    <p>Next step: run the deploy script again (version 1.21.1 or newer). It checks the copy and fetches it again until it is complete. It needs no key, no flow and no SharePoint site.</p></section></div>

  const states = sourceStates(watch, cache, on)
  const state = (x: (typeof states)[number]) => !x.on ? 'Not connected' : !x.parts ? 'Nothing to ask yet: press Start watching' : x.errors.length ? `No clear answer at ${clock(x.tried!)}: ${x.errors[0]}${x.oldest ? ` The answer of ${clock(x.oldest)} (${since(x.oldest)}) is shown.` : ''}` : x.answered < x.parts ? `${x.answered} of ${x.parts} parts answered so far` : `Answered ${since(x.oldest!)}, at ${clock(x.oldest!)}`
  const tile = (n: number, label: string, bad: boolean, ok: boolean, src?: Source) => <div className={`card ds-tile${ok && n && bad ? ' bad' : ''}`}><b>{ok ? n : '?'}</b><span>{label}{ok ? '' : live && src && on[src] === false ? ' (not connected)' : ' (not checked yet)'}</span></div>
  const field = (key: keyof Form, label: string, ph: string) => <label>{label}<input value={form[key]} placeholder={ph} onChange={(e) => setForm({ ...form, [key]: e.target.value })} /></label>
  return <div className="bm ds">
    <section className="card"><div className="ds-head"><div><h2>{live && <span className={`ds-dot${doing ? ' on' : ''}`} aria-hidden />}{live ? 'Live security dashboard' : 'Security dashboard'}</h2>
      <p className={`bm-note${!live && d.old ? ' warn' : ''}`}>{d.lastCheck ? `${!live && d.old ? 'WARNING, OLD RESULTS. ' : ''}Last answer: ${time(d.lastCheck)}.` : 'Loading the first results…'}{live && ' Asks the sources by itself while this page is open.'}</p></div>
      <button className="btn" disabled={!!doing} onClick={() => now.current()}>{doing ? 'Asking…' : 'Refresh now'}</button></div>
      <p className="bm-note ds-doing" aria-live="off">{doing ? <><span className="spin" /> {doing}</> : live ? `Up to date. ${last ? `Last round at ${clock(last.at)}: ${last.asked} question${last.asked === 1 ? '' : 's'} asked, ${last.answered} answered${last.failed ? `, ${last.failed} without a clear answer` : ''}${last.fresh ? `, ${last.fresh} not asked again because the answer is only a moment old` : ''}.` : ''}` : ''}</p>
      {live && off.length > 0 && <div className="banner bm-err" role="alert"><b>Some parts are not connected: {names(off)}.</b> This app has an older copy of the connector "Blast Map Free Checks" without them. The other parts work. Next step: run the deploy script again (version 1.21.1 or newer). It fetches the copy again until it is complete.</div>}
      {live && <details className="ds-sources"><summary className="bm-note">When each source last answered</summary>
        <table className="bm-table"><thead><tr><th>Source</th><th>Last answer</th><th>Asked by itself</th></tr></thead><tbody>{states.map((x) => <tr key={x.src} className={!x.on || x.errors.length ? 'warn' : ''}><td>{x.name}</td><td>{state(x)}</td><td>{x.on ? `every ${mins(x.every)}` : '-'}</td></tr>)}</tbody></table>
        <p className="bm-note">This page is as fresh as each source. "Now" means: asked at that moment. The source itself can be hours behind the real world. "Refresh now" asks every source again at that click. It does not ask the same source more often than once in {mins(AT_ONCE.news)} (NVD: {mins(AT_ONCE.holes)}, malware logs and lookalike websites: {mins(AT_ONCE.malware)}), because the free services have limits.</p>
        <p className="bm-note">The alert flow "Blast Map - Breach watch" is not started by this button. It runs on its own timer, and Microsoft lets an app like this start only flows with a Power Apps trigger. You do not need it for this page: the button asks the sources directly.{savedReady ? ' What the flow saved is read again at every refresh.' : ''}</p></details>}
      {error && <div className="banner bm-err" role="alert">The saved results of the alert flow could not be read: {error}</div>}
      {live && (edit ? <div className="ds-watch"><h3>{started ? 'What to watch' : 'Watch your own company too'}</h3>
        <div className="bm-form">{field('domains', 'Your company domains', 'company.com')}{field('brands', 'Your brand names', 'Contoso')}{field('suppliers', 'Supplier domains (optional)', 'supplier.com, payroll.com')}</div>
        <p className="bm-note">When you press the button, your domain names go to Hudson Rock, names that look like your domain go to Google DNS, and your brand names go to Google News. No staff address is sent.</p>
        {errors.length > 0 && <div className="banner bm-err" role="alert">{errors.join(' ')}</div>}
        <div className="row"><button className="btn primary" disabled={!form.domains.trim() && !form.brands.trim()} onClick={start}>{started ? 'Save' : 'Start watching'}</button>{started && <button className="btn" onClick={() => setEdit(false)}>Cancel</button>}</div></div>
        : <p className="bm-note">Watching: {[...watch.domains, ...watch.brands, ...watch.suppliers].join(', ')} <button className="btn sm" onClick={() => setEdit(true)}>Change</button></p>)}
      {d.unchecked.length > 0 && <details><summary className="bm-note warn">{d.unchecked.length} part(s) gave no clear answer last time</summary><ul className="bm-note">{d.unchecked.map((x) => <li key={x}>{x}</li>)}</ul></details>}
      <div className="ds-tiles">{tile(people.length, 'people in known leaks', true, k.people)}{tile(d.sites.length, 'own or supplier sites leaked', true, k.sites, 'list')}{tile(d.dark.length, 'malware log findings', true, k.dark, 'malware')}{tile(d.fakes.length, 'possible fake sites and accounts', true, k.fakes, 'fakes')}{tile(d.mentions.length, 'brand mentions', false, k.mentions, 'news')}{tile(attacked.length, 'Azure, AWS and AI holes used by attackers', false, k.holes, 'attacked')}</div>
      <p className="bm-note">A zero does not prove that you are safe. It means that these sources showed nothing.</p>
    </section>

    <section className="card tw"><h2>Breached people <span className="pill mut">{k.people ? people.length : '?'}</span></h2>
      {people.length ? <table className="bm-table"><thead><tr><th>Person</th><th>Leak and first step</th><th>Found</th><th></th></tr></thead><tbody>{people.slice(0, 100).map(([email, f]) => <tr key={email}><td>{email}</td><td>{f.map((x) => <div key={x.text}>{x.text}</div>)}</td><td>{ago(f[0]!.when)}</td><td><button className="btn sm" onClick={() => onOpenPerson(email)}>Open in Blast Map</button></td></tr>)}</tbody></table> : <p className="bm-note">{k.people ? `None of the ${people0.checked || ''} checked people is in a known leak.`.replace('  ', ' ') : 'Nobody checked yet.'}</p>}
      {live && <p className="row"><button className="btn sm" onClick={onCheckPeople}>Check people in Blast Map</button><span className="bm-note">This part is not automatic: the free breach service allows only a few checks an hour. People you check there show up here until you close the app.</span></p>}
    </section>
    <div className="ds-grid">
      <List title="Own and supplier sites" items={d.sites} empty="Not in the public breach list of the last 24 months." known={k.sites} off={live && on.list === false} />
      <List title="Dark web: malware logs" items={d.dark} empty="No stolen logins listed for your domains." known={k.dark} off={live && on.malware === false} note="Counts of infected computers, not names. Clean the computers first, then change passwords." />
      <List title="Fake websites and social media" items={d.fakes} empty="Nothing found." known={k.fakes} off={live && on.fakes === false} note="Registered does not mean fake: it can be yours. Mark your own sites with Ours in Blast Map. Social networks cannot be searched by themselves without a key: use the links in Blast Map." />
      <List title="Brand mentions" items={d.mentions} empty="Nothing found." known={k.mentions} off={live && on.news === false} note="Public news of the last 30 days. Many are false alarms." />
    </div>

    <section className="card"><h2>Azure, AWS and AI: breaches and holes</h2><p className="bm-note">News for everybody, not findings about your company. {topic.updated ? `Updated ${time(topic.updated)}.` : noTopic ? 'Not connected. See the note at the top.' : 'Loading…'}</p>
      <div className="seg">{d.topics.map((t) => <button key={t.kind} className={tab === t.kind ? 'on' : ''} aria-pressed={tab === t.kind} onClick={() => setTab(t.kind)}>{TOPIC_NAMES[t.kind]} ({t.vulns.length + t.news.length})</button>)}</div>
      <h3>Known holes (vulnerabilities)</h3>
      {topic.vulns.length ? <div className="ds-cards">{topic.vulns.map((v) => <details key={v.id} className="ds-v"><summary><b>{v.name || (v.text.length > 110 ? `${v.text.slice(0, 109)}…` : v.text) || v.id}</b><span>{v.type === 'kev' && <span className="pill bad">used by attackers</span>} <span className={`pill ${(v.score ?? 0) >= 9 ? 'bad' : (v.score ?? 0) >= 7 ? 'warn' : 'mut'}`}>{score(v)}</span></span></summary>
        <p>{v.text || 'No description.'}</p><p><b>What to do:</b> {advice(v.name, v.text)}</p>{v.fix && <p className="bm-note"><b>Official text from CISA:</b> {v.fix}</p>}<p><Out href={v.link}>{v.id}: full details</Out>{v.date && <span className="bm-note"> added {v.date}</span>}</p></details>)}</div>
        : <p className="bm-note">{topic.updated ? 'None in the lists right now.' : noTopic || (live && on.attacked === false && on.holes === false) ? 'Not connected.' : 'Not checked yet.'}</p>}
      <h3>Breach news of the last 7 days</h3>
      {topic.news.length ? <ul className="ds-list">{topic.news.map((n) => <li key={n.link + n.title}><Out href={n.link}>{n.title}</Out> <span className="bm-note">{n.date}</span><br /><span className="bm-note">If it concerns you: {newsAdvice(n.title)}</span></li>)}</ul> : <p className="bm-note">{topic.updated && on.news !== false ? 'No news found.' : live && on.news === false ? 'Not connected.' : 'Not checked yet.'}</p>}
    </section>
    <div className="ds-grid">
      <World title="Biggest newly listed breaches" items={d.services} note="Services added to Have I Been Pwned in the last 90 days. Did your staff use one of them?" />
      {d.gangs.length > 0 && <World title="Newest on ransomware leak sites" items={d.gangs} note="Companies that gangs claim to have attacked. Claims are not proof. The list does not say if they used Azure or AWS. Source: ransomware.live." />}
    </div>
    <p className="bm-note ds-src">Sources: breach list from <Out href="https://haveibeenpwned.com">Have I Been Pwned</Out> (CC BY 4.0). Holes used by attackers from the CISA KEV list (public domain, CC0). Scores and descriptions from the NVD: this product uses data from the NVD API but is not endorsed or certified by the NVD. Malware-log counts from Hudson Rock. News links from Google News. Each source can be wrong or late.</p>
  </div>
}
