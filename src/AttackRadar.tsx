import { useMemo, useState } from 'react'
import { parseSignIns } from './evidence'
import type { SignIn } from './evidence'
import { blockList, decoyIdeas, findAttackers, sampleRadarLog } from './radar'
import { COLORS, mapSvg, placeOf } from './trace'
import type { Pin } from './trace'
import type { Person } from './types'
import { download, errText } from './util'

const KEY = 'occ.decoys'
const PILL = { certain: 'bad', likely: 'bad', possible: 'warn' } as const

/** Who is attacking the whole company right now, from one sign-in log. */
export function AttackRadar({ me, demo, onPeople }: { me: Person | null; demo: boolean; onPeople: (emails: string[]) => void }) {
  const [decoys, setDecoys] = useState(() => { if (demo) return 'payroll.admin@contoso.com'; try { return localStorage.getItem(KEY) ?? '' } catch { return '' } })
  const [rows, setRows] = useState<SignIn[] | null>(null), [error, setError] = useState<string | null>(null)
  const list = useMemo(() => (rows ? findAttackers(rows, decoys.split(/[\s,;]+/)) : []), [rows, decoys])
  const pins = useMemo(() => list.slice(0, 40).flatMap((a, i): Pin[] => { const p = placeOf(a.rows); return p ? [{ n: String(i + 1), ip: a.ip, ...p, kind: a.level === 'possible' ? 'unknown' : 'open', label: a.rows[0]!.location }] : [] }), [list])
  const block = blockList(list), inside = [...new Set(list.filter((a) => !a.shared).flatMap((a) => a.gotIn))]
  const load = async (f: File | undefined) => { if (!f) return; setError(null); setRows(null); try { setRows(parseSignIns(await f.text())) } catch (e) { setError(errText(e)) } }
  const domain = demo ? 'contoso.com' : me?.email.split('@')[1] ?? 'company.com'
  return (
    <section className="card">
      <h2>Attack radar</h2>
      <p>Find who attacks your whole company, also when nobody has leaked yet.</p>
      <div className="bm-form"><label className="wide">Decoy accounts (real accounts that nobody uses)<input value={decoys} placeholder={decoyIdeas(domain).join(', ')} onChange={(e) => { setDecoys(e.target.value); if (!demo) try { localStorage.setItem(KEY, e.target.value) } catch { /* ignore */ } }} /></label></div>
      <details className="bm-note"><summary>How to set a decoy</summary><ol><li>In Microsoft Entra, create a user with a tempting name, like {decoyIdeas(domain)[0]}.</li><li>Give it no licence, no roles and no groups, and a long random password that you do not keep.</li><li>Tell nobody. Type it above. Anyone who tries to sign in with it is not your staff.</li></ol></details>
      <p className="bm-note">In <a href="https://entra.microsoft.com" target="_blank" rel="noreferrer">Microsoft Entra</a>, open Sign-in logs, keep all users, and download JSON or CSV. The file stays in this browser.</p>
      <input type="file" accept=".csv,.json,text/csv,application/json" aria-label="Sign-in log of all users" onChange={(e) => void load(e.target.files?.[0])} />
      {demo && <button className="btn sm" onClick={() => setRows(sampleRadarLog(Date.now()))}>Use sample company log</button>}
      {error && <div className="banner bm-err" role="alert">{error}</div>}
      {rows && (<div aria-live="polite">
        <p><b>{list.length ? `${list.length} address(es) behave like an attacker.` : 'No address in this file behaves like an attacker.'}</b> {rows.length.toLocaleString()} sign-ins read. Slow attacks from many addresses can stay hidden.</p>
        {inside.length > 0 && <div className="banner bm-err" role="alert"><b>{inside.length} login(s) worked from a suspicious address:</b> {inside.slice(0, 10).join(', ')}{inside.length > 10 ? ` and ${inside.length - 10} more` : ''}. <button className="btn sm" onClick={() => onPeople(inside)}>Check these people</button></div>}
        {pins.length > 0 && <><div dangerouslySetInnerHTML={{ __html: mapSvg(pins, true) }} /><div className="bm-legend"><span><i style={{ background: COLORS.open[0] }} />Attacker</span><span><i style={{ background: COLORS.unknown[0] }} />Check first</span></div></>}
        <div className="col" style={{ marginTop: 10 }}>{list.slice(0, 40).map((a, i) => (
          <div key={a.ip} className="item bm-attacker"><div><div className="name">{i + 1}. {a.ip} · {a.rows[0]!.location}</div><div className="bm-note">{a.why.join(' ')} {a.tried.length} account(s) seen.{a.shared && ' Several of your people sign in here normally, so this can be your own office.'}</div></div>
            <div className="bm-side"><span className={`pill ${PILL[a.level]}`}>{a.level === 'certain' ? 'attacker' : a.level === 'likely' ? 'likely attacker' : 'check'}</span></div></div>))}</div>
        {block && <><button className="btn primary" style={{ marginTop: 10 }} onClick={() => download('block-these-addresses.txt', block + '\n', 'text/plain')}>Download block list ({block.split('\n').length})</button>
          <p className="bm-note">In Entra, open Conditional Access, Named locations, add an IP ranges location and upload this file. Then make a policy that blocks it. Start in report-only mode, and keep one emergency admin outside the policy. Attackers change addresses often, so a second check (MFA) still matters more.</p></>}
      </div>)}
    </section>)
}
