import { useEffect, useState } from 'react'
import type { ContainEntry } from './blast'
import { afterLock, closingHtml, findCauses, fixList, lockedAt, openPoints } from './cause'
import type { CaseFile, Mark } from './cause'
import type { SignIn } from './evidence'
import { saveBlob } from './report'
import type { LeakHit, Person } from './types'

const PILL = { strong: 'bad', likely: 'warn', possible: 'mut' } as const
type Store = Record<string, CaseFile>

/** Root cause and closing checklist for one person. Kept in this browser. */
export function CloseCase({ person, hits, leakDate, mine, unknown, openItems, log, demo, flash }: { person: Person; hits: LeakHit[]; leakDate: string; mine: SignIn[]; unknown: SignIn[]; openItems: number; log: ContainEntry[]; demo: boolean; flash: (m: string) => void }) {
  const key = `occ.cases.${demo ? 'demo' : 'live'}`, id = `${person.email.toLowerCase()}|${leakDate}`
  const read = (): Store => { try { return JSON.parse(localStorage.getItem(key) ?? '{}') as Store } catch { return {} } }
  const [file, setFile] = useState<CaseFile>(() => read()[id] ?? { marks: {} })
  useEffect(() => { setFile(read()[id] ?? { marks: {} }) }, [id, key])   // eslint-disable-line react-hooks/exhaustive-deps
  const save = (f: CaseFile) => { setFile(f); try { localStorage.setItem(key, JSON.stringify({ ...read(), [id]: f })) } catch { /* ignore */ } }

  const causes = findCauses({ hits, mine, unknown }), fixes = fixList(causes, openItems)
  const lock = lockedAt(log, person.email, demo), after = afterLock(lock, mine, unknown), left = openPoints(fixes, file, after)
  const closed = !!file.closedAt && !left.length
  const setMark = (fix: string, as: Mark | '') => { const marks = { ...file.marks }; if (as) marks[fix] = { as, at: new Date().toISOString() }; else delete marks[fix]; save({ marks }) }
  const report = () => { saveBlob('closing-report.html', closingHtml({ person: person.email, leak: [...new Set(hits.map((h) => h.source))].join(', '), leakDate, causes, fixes, file, after, lock, actions: log.filter((l) => l.person === person.email && !l.dryRun && l.demo === demo), demo }), 'text/html'); flash('Closing report downloaded') }
  return (
    <section className="card">
      <div className="row"><h2>Find the cause and close it</h2><div className="spacer" /><span className={`pill ${closed ? 'ok' : 'warn'}`}>{closed ? 'closed' : `${left.length} open`}</span></div>
      <h3>How they probably got in</h3>
      {causes.length ? <div className="col">{causes.map((c) => <div key={c.id} className="item bm-cause"><div><div className="name">{c.title}</div><div className="bm-note">{c.because}</div></div><div className="bm-side"><span className={`pill ${PILL[c.sure]}`}>{c.sure}</span></div></div>)}</div> : <p>Not known yet.</p>}
      <p className="bm-note">{mine.length ? 'Worked out with fixed rules, without AI. It is a lead, not proof: ask the person too.' : 'This uses only the leak. Open the sign-in log above to find out more.'}</p>
      <h3>Is the thief out?</h3>
      {after.state === 'active' ? <div className="banner bm-err" role="alert"><b>No. {after.ip} signed in again after the lock</b> ({new Date(after.at!).toLocaleString()}). Block sign-in, then check sign-in methods and allowed apps.</div>
        : <p>{after.state === 'not-locked' ? 'The login is not locked yet. Use "Contain it" above.' : after.state === 'need-log' ? `Locked ${new Date(lock).toLocaleString()}. Wait 1 hour, then open a newer sign-in log above.` : 'No unknown address you ticked got in again after the lock, in the log you opened.'}</p>}
      <h3>Close every hole</h3>
      <div className="col">{fixes.map((f) => (
        <div key={f.id} className="item"><div><div className="name">{f.text}</div>{(f.why || f.link) && <div className="bm-note">{f.why} {f.link && <a href={f.link} target="_blank" rel="noreferrer">Go to page</a>}</div>}</div>
          <div className="bm-side">{f.id === 'quiet' && after.state === 'quiet' ? <span className="pill ok">checked in the log</span> : <select aria-label={`Status: ${f.text}`} value={file.marks[f.id]?.as ?? ''} onChange={(e) => setMark(f.id, e.target.value as Mark | '')}><option value="">Open</option><option value="done">Done</option><option value="skip">Not needed</option></select>}</div></div>))}</div>
      <div className="row" style={{ marginTop: 12 }}>
        {!closed && <button className="btn primary" disabled={!!left.length} onClick={() => { save({ ...file, closedAt: new Date().toISOString() }); flash('Case closed') }}>Close the case</button>}
        {closed && <button className="btn" onClick={() => save({ marks: file.marks })}>Open it again</button>}
        <button className="btn" onClick={report}>Download closing report</button></div>
      {!closed && left.length > 0 && <p className="bm-note">You can close the case when all {left.length} open point(s) are done. Blast Map cannot check the steps you mark yourself.</p>}
    </section>)
}
