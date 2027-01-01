import { useEffect, useState } from 'react'
import { checkSite, lookalikes, rdapUrl, SOCIAL, socialAlert } from './brand'
import type { Site } from './brand'
import { cleanDomain } from './alertFlow'
import type { Person } from './types'
import { download, toCsv } from './util'

const get = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') as T ?? d } catch { return d } }
const put = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* ignore */ } }
export const OURS = 'occ.brand.ours'

/** Fake websites (checked through DNS) and fake social accounts (opened for a person to judge). */
export function BrandGuard({ me, demo }: { me: Person | null; demo: boolean }) {
  const [domain, setDomain] = useState(demo ? 'contoso.com' : ''), [brand, setBrand] = useState(demo ? 'Contoso' : '')
  const [sites, setSites] = useState<Site[]>([]), [busy, setBusy] = useState<string | null>(null), [error, setError] = useState<string | null>(null), [done, setDone] = useState('')
  const [ours, setOurs] = useState<string[]>(() => get(OURS, []))
  const [found, setFound] = useState<Record<string, string>>(() => get('occ.brand.social', {}))
  useEffect(() => { const d = me?.email.split('@')[1]; if (d && !demo) { setDomain((x) => x || d); setBrand((x) => x || d.split('.')[0]!) } }, [me, demo])
  const mark = (n: string) => { const o = ours.includes(n) ? ours.filter((x) => x !== n) : [...ours, n]; setOurs(o); put(OURS, o) }

  const run = async () => {
    const d = cleanDomain(domain), list = lookalikes(d), out: Site[] = []
    setDomain(d); setError(null); setSites([]); setDone('')
    if (!list.length) { setError('Type a domain like company.com.'); return }
    try {
      if (demo) { await new Promise((r) => setTimeout(r, 500)); out.push(...list.map((name, i): Site => ({ name, state: [0, 10, 18].includes(i) ? 'taken' : 'free', mail: i === 10 }))) }
      else for (let i = 0; i < list.length; i += 6) {
        setBusy(`Checking ${i + 1} to ${Math.min(i + 6, list.length)} of ${list.length}`)
        out.push(...await Promise.all(list.slice(i, i + 6).map((n) => checkSite(n).catch((): Site => ({ name: n, state: 'unknown', mail: false })))))
        if (i === 0 && out.every((s) => s.state === 'unknown')) throw new Error('blocked')
      }
      setSites(out.filter((s) => s.state !== 'free').sort((a, b) => Number(b.state === 'taken') - Number(a.state === 'taken') || Number(b.mail) - Number(a.mail)))
      setDone(`${out.filter((s) => s.state === 'taken').length} of ${list.length} likely lookalike names are registered.`)
    } catch { setError('Power Apps blocks this check from inside the app. The Power Automate flow below does it every day without that limit. To allow it here: Power Platform admin center, your environment, Settings, Privacy + Security, Content security policy, App tab, add https://dns.google to connect-src.') }
    setBusy(null)
  }
  const q = encodeURIComponent(brand.trim())
  return (
    <section className="card">
      <h2>Fake websites and fake accounts</h2>
      <p>Find who pretends to be your brand.</p>
      <div className="bm-form"><label>Your domain<input value={domain} placeholder="company.com" disabled={!!busy} onChange={(e) => setDomain(e.target.value)} /></label><label>Your brand name<input value={brand} placeholder="Contoso" onChange={(e) => setBrand(e.target.value)} /></label></div>
      <h3>Websites that look like yours</h3>
      <div className="row"><button className="btn primary" disabled={!!busy || !domain.trim()} onClick={run}>Find lookalike websites</button>
        {sites.length > 0 && <button className="btn" onClick={() => download('lookalike-websites.csv', toCsv(sites.map((s) => ({ Website: s.name, State: s.state, CanReceiveEmail: s.mail, Ours: ours.includes(s.name) }))), 'text/csv')}>Download list</button>}</div>
      <div aria-live="polite">{busy && <p><span className="spin" /> {busy}</p>}{done && !busy && <p><b>{done}</b> Registered does not mean fake: it can be yours or an honest company.</p>}</div>
      {error && <div className="banner bm-err" role="alert">{error}</div>}
      <div className="col">{sites.map((s) => { const mine = ours.includes(s.name); return (
        <div key={s.name} className="item bm-site"><div><div className="name">{s.name}</div><div className="bm-note">{s.state === 'unknown' ? 'Could not be checked.' : s.mail ? 'Registered and set up for email, so it may send fake emails in your name.' : 'Registered.'} <a href={`https://lookup.icann.org/en/lookup?name=${s.name}`} target="_blank" rel="noreferrer">Who registered it</a>, <a href={rdapUrl(s.name)} target="_blank" rel="noreferrer">raw record</a>, <a href="https://safebrowsing.google.com/safebrowsing/report_phish/" target="_blank" rel="noreferrer">report phishing</a></div></div>
          <div className="bm-side">{mine ? <span className="pill ok">ours</span> : s.state === 'taken' && <span className={`pill ${s.mail ? 'bad' : 'warn'}`}>{s.mail ? 'check first' : 'check'}</span>}<button className="btn sm" aria-label={`${mine ? 'Not ours' : 'This is ours'}: ${s.name}`} onClick={() => mark(s.name)}>{mine ? 'Not ours' : 'This is ours'}</button></div></div>) })}</div>
      <p className="bm-note">Do not visit a suspicious site on a work computer. To have one removed, send the registrar proof of your brand. This checks up to 60 likely names, not every possible fake.</p>
      <h3>Fake social media accounts</h3>
      <p className="bm-note">These networks have no open search for apps, so you look and decide. Open each search, note what you find, and report fakes.</p>
      {brand.trim().length > 1 && <div className="col">{SOCIAL.map((n) => (
        <div key={n.name} className="item"><div><div className="name">{n.name}</div><div className="bm-note"><a href={n.search(q)} target="_blank" rel="noreferrer">Search for {brand.trim()}</a>, <a href={n.report} target="_blank" rel="noreferrer">report a fake</a></div></div>
          <div className="bm-side"><select aria-label={`Result on ${n.name}`} value={found[n.name] ?? ''} onChange={(e) => { const f = { ...found, [n.name]: e.target.value }; setFound(f); put('occ.brand.social', f) }}><option value="">Not checked</option><option value="ok">No fake seen</option><option value="fake">Fake found</option><option value="sent">Reported</option></select></div></div>))}</div>}
      {brand.trim().length > 2 && <ol className="bm-note"><li>To be alerted by itself: open <a href={socialAlert(brand.trim())} target="_blank" rel="noreferrer">this ready-made Google Alert</a>.</li><li>Under "Show options", set "Deliver to" to RSS feed and create it.</li><li>Copy the RSS address into "More RSS feeds" below and download the flow again. Google sees only part of these networks, so keep checking by hand too.</li></ol>}
    </section>)
}
