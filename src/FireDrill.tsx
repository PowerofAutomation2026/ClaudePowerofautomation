import { useRef, useState } from 'react'
import { parseLeaks } from './blast'
import { drillRow, drillTrend, rankDrill, rememberDrill } from './insight'
import type { DrillMemory, DrillRow } from './insight'
import type { Backend, Env } from './types'
import { download, toCsv, errText } from './util'

const MAX = 10

/** Practice run before any leak: who would hurt the business most. Reads only. */
export function FireDrill({ backend, demo, envs, text, busy, setBusy, canConns, onRows }: { backend: Backend; demo: boolean; envs: Env[]; text: string; busy: string | null; setBusy: (s: string | null) => void; canConns: boolean; onRows?: (r: DrillRow[]) => void }) {
  const key = `occ.drill.${demo ? 'demo' : 'live'}`
  const [rows, setRows] = useState<DrillRow[]>([])
  const [old, setOld] = useState<DrillMemory>({})
  const [msg, setMsg] = useState<string | null>(null)
  const stop = useRef(false)
  const emails = parseLeaks(text).rows.map((r) => r.email)

  const run = async () => {
    let before: DrillMemory = {}
    try { before = JSON.parse(localStorage.getItem(key) ?? '{}') as DrillMemory } catch { /* first drill */ }
    setOld(before); setRows([]); setMsg(null); stop.current = false
    const out: DrillRow[] = [], list = emails.slice(0, MAX)
    for (const [i, email] of list.entries()) {
      if (stop.current) break
      setBusy(`Fire drill: ${email} (${i + 1} of ${list.length})`)
      try {
        const p = await backend.resolveUser(email)
        const res = await backend.listAssets(p, envs, () => { /* shown per person */ })
        let conns: number | null = null, partial = res.notes.some((n) => n.level !== 'info')
        if (canConns) { const c = await backend.listConnections!(p, envs, () => { /* shown per person */ }); conns = c.connections.length; partial ||= c.notes.length > 0 }
        out.push(drillRow(p, res.assets.filter((a) => a.kind !== 'agent' || !a.category || a.category === 'agent' || a.category === 'agentbuilder'), conns, partial))
      } catch (e) { out.push({ email, name: email, flows: [], agents: 0, apps: 0, conns: null, partial: true, error: errText(e).slice(0, 160) }) }
      setRows(rankDrill(out))
    }
    onRows?.(rankDrill(out))
    try { localStorage.setItem(key, JSON.stringify(rememberDrill(before, out, new Date().toISOString()))) } catch { /* ignore */ }
    setMsg(`${out.length} of ${emails.length} people checked.${emails.length > MAX ? ` One drill covers ${MAX} people. Put the next ones at the top of the box.` : ''}`)
    setBusy(null)
  }
  const top = rows.find((r) => !r.error && r.flows.length)
  return (
    <section className="card">
      <h2>Fire drill: who would hurt most?</h2>
      <p>Pretend each login in the box above leaks today. See what may stop, and fix it before it happens.</p>
      <p className="bm-note">Reads only. Nothing is changed and nobody is told.</p>
      <div className="row"><button className="btn primary" disabled={!!busy || !envs.length || !emails.length} onClick={run}>Run fire drill</button>
        {busy?.startsWith('Fire drill') && <button className="btn" onClick={() => { stop.current = true }}>Stop</button>}
        {rows.length > 0 && !busy && <button className="btn" onClick={() => download('fire-drill.csv', toCsv(rows.map((r) => ({ Email: r.email, RunningFlows: r.error ? '' : r.flows.length, Agents: r.error ? '' : r.agents, Apps: r.error ? '' : r.apps, Connections: r.conns ?? '', Complete: !r.partial, Flows: r.flows.join('; '), Error: r.error ?? '' }))), 'text/csv')}>Download CSV</button>}</div>
      {!busy && (!emails.length || !envs.length) && <p className="bm-note">{!emails.length ? 'Type the email addresses of the people to test in the box at the top first.' : 'The list of environments is not loaded yet, so the drill cannot start. Open the Ownership tab and look at the message there.'}</p>}
      <div aria-live="polite">{busy?.startsWith('Fire drill') && <p><span className="spin" /> {busy}</p>}
        {msg && <p className="bm-note">{msg}</p>}
        {msg && top && <p><b>Start with {top.name}:</b> {top.flows.length} running flow(s) depend on this one login. Move them, and the connections they use, to a service account.</p>}</div>
      <div className="col">{rows.map((r) => (
        <div key={r.email} className="item bm-drill"><div><div className="name">{r.name}</div>
          {r.error ? <div className="bm-note warn">Not checked: {r.error}</div> : <>
            <div className="bm-note">{r.agents} agents, {r.apps} apps, {r.conns ?? '?'} connections. {drillTrend(r, old)}</div>
            {r.flows.length > 0 && <div className="bm-note">May stop: {r.flows.slice(0, 4).join(', ')}{r.flows.length > 4 ? ` and ${r.flows.length - 4} more` : ''}</div>}
            {r.partial && <div className="bm-note warn">Some environments could not be read, so the real number can be higher.</div>}</>}</div>
          {!r.error && <div className="bm-side"><span className={`pill ${r.flows.length ? 'bad' : 'mut'}`}>{r.flows.length} running flow{r.flows.length === 1 ? '' : 's'}</span></div>}</div>))}</div>
    </section>)
}
