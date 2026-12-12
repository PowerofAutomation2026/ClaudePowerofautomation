import { useEffect, useMemo, useRef, useState } from 'react'
import type { Asset, Backend, Env, EnvRoleState, Person, RoleCatalogEntry, RoleTier } from '../types'
import { download, toCsv } from '../util'
import {
  accessModeLabel, adminUsersUrl, diffRoles, effectiveRoles, findingsFor, matrixColumns, readinessFor, riskScore, roleCsvRows,
  rolesScript, scoreBand, tierOf, TIER_LABEL, TIER_ORDER, topTier,
} from './analyze'

type Tab = 'matrix' | 'findings' | 'compare' | 'grant' | 'scripts'
const STATUS_PILL: Record<EnvRoleState['status'], { cls: string; label: string }> = {
  ok: { cls: 'ok', label: 'member' }, 'not-member': { cls: 'mut', label: 'not a member' }, 'no-route': { cls: 'warn', label: 'no route' }, error: { cls: 'bad', label: 'error' },
}

function Gauge({ score }: { score: number }) {
  const band = scoreBand(score)
  const r = 34, c = 2 * Math.PI * r
  return (
    <div className="gauge" role="img" aria-label={`Privilege exposure ${score} of 100: ${band.label}`}>
      <svg viewBox="0 0 84 84" width="84" height="84">
        <circle cx="42" cy="42" r={r} className="g-track" />
        <circle cx="42" cy="42" r={r} className={`g-val t-${band.tone}`} strokeDasharray={`${(c * score) / 100} ${c}`} transform="rotate(-90 42 42)" />
      </svg>
      <div className="g-n"><b>{score}</b><span>{band.label}</span><span>exposure</span></div>
    </div>
  )
}

const TierDot = ({ tier }: { tier: RoleTier }) => <i className={`tier-dot tier-${tier}`} title={TIER_LABEL[tier]} />

export function RolesDrawer({ backend, user, envs, assets, onClose, flash }: {
  backend: Backend; user: Person; envs: Env[]; assets: Asset[]; onClose: () => void; flash: (m: string) => void
}) {
  const [tab, setTab] = useState<Tab>('matrix')
  const [states, setStates] = useState<EnvRoleState[] | null>(null)
  const [prog, setProg] = useState<{ done: number; total: number; env: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [tiers, setTiers] = useState<Set<RoleTier>>(new Set(TIER_ORDER))
  const [onlyOk, setOnlyOk] = useState(false)
  // compare / readiness
  const [otherEmail, setOtherEmail] = useState('')
  const [other, setOther] = useState<{ p: Person; states: EnvRoleState[] } | null>(null)
  const [otherBusy, setOtherBusy] = useState<string | null>(null)
  const [onlyDiff, setOnlyDiff] = useState(true)
  // grant
  const [grantFor, setGrantFor] = useState<'user' | 'other'>('user')
  const [grantEnv, setGrantEnv] = useState('')
  const [catalog, setCatalog] = useState<RoleCatalogEntry[] | null>(null)
  const [grantRole, setGrantRole] = useState('')
  const [grantMsg, setGrantMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [granting, setGranting] = useState(false)
  const [script, setScript] = useState('')
  const run = useRef(0)

  const supported = !!backend.listUserRoles
  const scan = async () => {
    if (!backend.listUserRoles) return
    const id = ++run.current
    setErr(null); setStates(null); setProg({ done: 0, total: envs.length, env: '' })
    try {
      const s = await backend.listUserRoles(user, envs, (done, total, env) => { if (run.current === id) setProg({ done, total, env }) })
      if (run.current === id) setStates(s)
    } catch (e) { if (run.current === id) setErr((e as Error).message) } finally { if (run.current === id) setProg(null) }
  }
  useEffect(() => { void scan(); return () => { run.current++ } }, [backend, user.id, envs.map((e) => e.id).join('|')]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (states ?? []).filter((e) => !onlyOk || e.status === 'ok'), [states, onlyOk])
  const cols = useMemo(() => matrixColumns(shown).filter((c) => tiers.has(tierOf(c).tier)), [shown, tiers])
  const score = useMemo(() => riskScore(states ?? []), [states])
  const findings = useMemo(() => (states ? findingsFor(states, assets) : []), [states, assets])
  const tierCount = useMemo(() => {
    const m: Record<RoleTier, number> = { critical: 0, high: 0, elevated: 0, standard: 0 }
    for (const e of states ?? []) for (const r of effectiveRoles(e)) m[tierOf(r.name).tier]++
    return m
  }, [states])
  const readiness = useMemo(() => (other ? readinessFor(other.states, assets) : []), [other, assets])
  const diff = useMemo(() => (other && states ? diffRoles(states, other.states).filter((d) => !onlyDiff || d.a !== d.b) : []), [other, states, onlyDiff])

  const loadOther = async () => {
    if (!backend.listUserRoles || !otherEmail.trim()) return
    setOtherBusy('Resolving user…'); setOther(null)
    try {
      const p = await backend.resolveUser(otherEmail.trim())
      if (p.id === user.id) throw new Error('That is the same user – enter the new owner or a peer to compare with.')
      setOtherBusy(`Reading roles of ${p.email}…`)
      const envIds = new Set([...envs.map((e) => e.id)])
      const s = await backend.listUserRoles(p, envs.filter((e) => envIds.has(e.id)))
      setOther({ p, states: s })
      setOtherBusy(null)
    } catch (e) { setOtherBusy(null); flash(`⚠ ${(e as Error).message}`) }
  }

  const grantTarget: { p: Person; states: EnvRoleState[] } | null = grantFor === 'other' ? other : states ? { p: user, states } : null
  const grantEnvState = grantTarget?.states.find((e) => e.envId === grantEnv)
  useEffect(() => {
    setCatalog(null); setGrantRole(''); setGrantMsg(null)
    if (!grantEnv || !backend.listRoleCatalog) return
    let live = true
    backend.listRoleCatalog(grantEnv, grantEnvState?.businessUnitId).then((c) => live && setCatalog(c)).catch((e) => live && setGrantMsg({ ok: false, text: (e as Error).message }))
    return () => { live = false }
  }, [grantEnv, grantEnvState?.businessUnitId, backend])

  const doGrant = async () => {
    const role = catalog?.find((r) => r.id === grantRole)
    if (!role || !grantTarget || !grantEnvState) return
    if (grantEnvState.status !== 'ok') { setGrantMsg({ ok: false, text: `${grantTarget.p.email} is not a member of this environment yet – add them first (admin center → Users → Add user).` }); return }
    const t = tierOf(role.name).tier
    if ((t === 'critical' || t === 'high') && !window.confirm(`Grant the ${TIER_LABEL[t].toUpperCase()} role "${role.name}" to ${grantTarget.p.email} in ${grantEnvState.envName}?`)) return
    if (!backend.assignRole || !backend.canAssignRoles?.(grantEnv)) {
      setScript(rolesScript('grant', grantTarget.p, [grantEnvState], { role: role.name }))
      setGrantMsg({ ok: true, text: 'This build cannot assign roles directly – a pac script was generated below.' })
      return
    }
    setGranting(true); setGrantMsg(null)
    try {
      const r = await backend.assignRole(grantEnv, grantTarget.p, role)
      setGrantMsg({ ok: true, text: `${role.name} → ${grantTarget.p.email}: ${r}` })
      setGrantRole('')
      flash(`✔ ${role.name} granted in ${grantEnvState.envName}`)
      const fresh = await backend.listUserRoles!(grantTarget.p, envs.filter((e) => e.id === grantEnv))
      const merge = (arr: EnvRoleState[]) => arr.map((e) => (e.envId === grantEnv ? fresh[0] ?? e : e))
      if (grantFor === 'user') setStates((s) => (s ? merge(s) : s)); else setOther((o) => (o ? { ...o, states: merge(o.states) } : o))
    } catch (e) { setGrantMsg({ ok: false, text: (e as Error).message }) } finally { setGranting(false) }
  }

  const exportCsv = () => states && download(`security-roles-${user.email}.csv`, toCsv(roleCsvRows(user, states)), 'text/csv')
  const copy = (text: string) => { void navigator.clipboard?.writeText(text); flash('Copied') }

  return (
    <>
      <div className="drawer-bg" onClick={onClose} />
      <aside className="drawer wide" aria-label="Security roles">
        <div className="row" style={{ alignItems: 'flex-start' }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <h2>🔐 Security roles</h2>
            <div className="sub">Dataverse security roles of <b>{user.name}</b> ({user.email}) in {envs.length} environment(s) – direct and inherited from teams.</div>
            <div className="row" style={{ marginTop: 10 }}>
              {TIER_ORDER.map((t) => <span key={t} className={`tier-chip tier-${t}`}><TierDot tier={t} />{TIER_LABEL[t]} <b>{tierCount[t]}</b></span>)}
            </div>
          </div>
          {states && <Gauge score={score} />}
          <button className="btn sm" onClick={onClose} aria-label="Close">✕</button>
        </div>

        {!supported && <div className="banner" style={{ marginTop: 12 }}>This backend cannot read security roles.</div>}
        {prog && <div style={{ marginTop: 12 }}><div className="sub">Reading roles… {prog.env} ({prog.done}/{prog.total})</div><div className="progress"><i style={{ width: `${prog.total ? (prog.done / prog.total) * 100 : 0}%` }} /></div></div>}
        {err && <div className="risk" style={{ color: 'var(--bad)', marginTop: 10 }}>⚠ {err}</div>}

        <div className="row" style={{ marginTop: 14 }}>
          <div className="seg" role="tablist">
            {([['matrix', '▦ Matrix'], ['findings', `⚑ Findings${findings.filter((f) => f.level === 'bad' || f.level === 'warn').length ? ` (${findings.filter((f) => f.level === 'bad' || f.level === 'warn').length})` : ''}`], ['compare', '⇄ Compare & readiness'], ['grant', '＋ Grant'], ['scripts', '⌨ Scripts']] as [Tab, string][]).map(([k, l]) =>
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
          </div>
          <div className="spacer" />
          <button className="btn sm" disabled={!!prog} onClick={() => void scan()}>↻ Re-read</button>
          <button className="btn sm" disabled={!states} onClick={exportCsv}>⬇ CSV</button>
        </div>

        {tab === 'matrix' && states && (
          <div className="card" style={{ marginTop: 12, padding: 12 }}>
            <div className="row" style={{ marginBottom: 8 }}>
              {TIER_ORDER.map((t) => (
                <label key={t} className="chip" style={{ color: tiers.has(t) ? 'var(--text)' : undefined }}>
                  <input type="checkbox" checked={tiers.has(t)} onChange={() => setTiers((s) => { const n = new Set(s); if (n.has(t)) n.delete(t); else n.add(t); return n })} /> {TIER_LABEL[t]}
                </label>))}
              <label className="chip"><input type="checkbox" checked={onlyOk} onChange={(e) => setOnlyOk(e.target.checked)} /> Members only</label>
              <span className="sub" style={{ marginLeft: 'auto' }}><span className="cell-direct tier-standard" /> direct · <span className="cell-team tier-standard" /> via team</span>
            </div>
            <div className="tw" style={{ maxHeight: '55vh' }}>
              <table className="matrix">
                <thead><tr><th>Environment</th><th>Status</th>{cols.map((c) => <th key={c} className="rot" title={`${c} – ${tierOf(c).why}`}><div><TierDot tier={tierOf(c).tier} />{c}</div></th>)}</tr></thead>
                <tbody>{shown.map((e) => {
                  const eff = effectiveRoles(e)
                  const tt = topTier(e)
                  return (
                    <tr key={e.envId}>
                      <td><div className="name">{tt && <TierDot tier={tt} />}<a href={adminUsersUrl(e.envId)} target="_blank" rel="noreferrer">{e.envName}</a></div>
                        <div className="id">{e.businessUnit ?? e.detail ?? ''}{e.status === 'ok' && e.accessMode !== undefined && e.accessMode !== 0 ? ` · ${accessModeLabel(e.accessMode)}` : ''}</div></td>
                      <td><span className={`pill ${STATUS_PILL[e.status].cls}`} title={e.detail}>{STATUS_PILL[e.status].label}</span>{e.disabled && <span className="pill bad" style={{ marginLeft: 4 }}>disabled</span>}</td>
                      {cols.map((c) => {
                        const r = eff.find((x) => x.name === c)
                        return <td key={c} className="cell" title={r ? `${c}${r.via === 'team' ? ` – via team "${r.team}"` : ' – direct'}` : ''}>
                          {r ? <span className={`${r.via === 'team' ? 'cell-team' : 'cell-direct'} tier-${tierOf(c).tier}`}></span> : <span className="cell-none">·</span>}</td>
                      })}
                    </tr>)
                })}</tbody>
              </table>
              {!cols.length && <div className="empty"><div className="big">🗝️</div>No roles in the selected tiers.</div>}
            </div>
          </div>)}

        {tab === 'findings' && states && (
          <div className="col" style={{ marginTop: 12 }}>
            {findings.map((f) => (
              <div key={f.title} className={`finding f-${f.level}`}>
                <span className={`pill ${f.level === 'info' ? 'mut' : f.level}`}>{f.level === 'bad' ? 'risk' : f.level === 'warn' ? 'review' : f.level === 'ok' ? 'ok' : 'note'}</span>
                <div><div className="name">{f.title}</div><div className="sub">{f.detail}</div></div>
              </div>))}
            {!!assets.length && <div className="sub">Findings also consider the {assets.length} item(s) this user owns.</div>}
          </div>)}

        {tab === 'compare' && (
          <div className="col" style={{ marginTop: 12 }}>
            <div className="card">
              <div className="sub" style={{ marginBottom: 6 }}>Compare with the <b>new owner</b> (or a peer): role gaps per environment, and whether they are ready to receive this user's items.</div>
              <div className="row">
                <input style={{ flex: 1, minWidth: 220 }} placeholder="new.owner@contoso.com" value={otherEmail} onChange={(e) => setOtherEmail(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void loadOther()} />
                <button className="btn primary" disabled={!!otherBusy || !otherEmail.trim() || !states} onClick={() => void loadOther()}>{otherBusy ? <span className="spin" /> : '⇄'} Compare</button>
              </div>
              {otherBusy && <div className="sub" style={{ marginTop: 6 }}>{otherBusy}</div>}
            </div>
            {other && <>
              <div className="card">
                <div className="row"><b>Transfer readiness of {other.p.email}</b><span className="sub">for the environments where {user.name} owns items</span></div>
                {!readiness.length && <div className="sub" style={{ marginTop: 6 }}>Scan this user's items first to see readiness.</div>}
                <div className="col" style={{ marginTop: 8 }}>
                  {readiness.map((r) => (
                    <div key={r.envId} className="item">
                      <span className={`pill ${r.state === 'ready' ? 'ok' : r.state === 'blocked' ? 'bad' : r.state === 'unknown' ? 'mut' : 'warn'}`}>{r.state.replace('-', ' ')}</span>
                      <div><div className="name">{r.envName} <span className="sub">· {r.items} item(s)</span></div><div className="sub">{r.text}</div></div>
                      {r.state === 'needs-role' && <button className="btn sm st" onClick={() => { setGrantFor('other'); setGrantEnv(r.envId); setTab('grant') }}>＋ Grant role</button>}
                      {r.state === 'needs-member' && <a className="btn sm st" href={adminUsersUrl(r.envId)} target="_blank" rel="noreferrer">Add user ↗</a>}
                    </div>))}
                </div>
              </div>
              <div className="card tw">
                <div className="row" style={{ padding: '10px 10px 0' }}>
                  <b>Role differences</b>
                  <label className="chip"><input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} /> Only differences</label>
                  <div className="spacer" />
                  <button className="btn sm" onClick={() => { setScript(rolesScript('copy', other.p, other.states, { from: user, fromStates: states ?? [] })); setTab('scripts') }}>⌨ Script: copy roles → {other.p.email}</button>
                </div>
                <table><thead><tr><th>Environment</th><th>Role</th><th>{user.name}</th><th>{other.p.name}</th></tr></thead>
                  <tbody>{diff.map((d) => (
                    <tr key={d.envId + d.role}><td>{d.envName}</td><td><TierDot tier={d.tier} />{d.role}</td>
                      <td>{d.a ? '✔' : <span className="sub">—</span>}</td><td>{d.b ? '✔' : d.a ? <span className="pill warn">missing</span> : <span className="sub">—</span>}</td></tr>))}
                  </tbody></table>
                {!diff.length && <div className="empty">No differences.</div>}
              </div>
            </>}
          </div>)}

        {tab === 'grant' && (
          <div className="card col" style={{ marginTop: 12 }}>
            <div className="row">
              <div className="seg">
                <button className={grantFor === 'user' ? 'on' : ''} onClick={() => { setGrantFor('user'); setGrantEnv('') }}>{user.name}</button>
                <button className={grantFor === 'other' ? 'on' : ''} disabled={!other} title={other ? '' : 'Compare with a user first'} onClick={() => { setGrantFor('other'); setGrantEnv('') }}>{other?.p.name ?? 'Compared user'}</button>
              </div>
            </div>
            <div className="field"><label>Environment</label>
              <select value={grantEnv} onChange={(e) => setGrantEnv(e.target.value)} style={{ width: '100%' }}>
                <option value="">Choose…</option>
                {(grantTarget?.states ?? []).map((e) => <option key={e.envId} value={e.envId} disabled={e.status === 'no-route' || e.status === 'error'}>{e.envName} – {STATUS_PILL[e.status].label}</option>)}
              </select></div>
            {grantEnv && <div className="field"><label>Role {grantEnvState?.businessUnit ? `(business unit ${grantEnvState.businessUnit})` : ''}</label>
              {!catalog && !grantMsg ? <span className="spin" /> : <select value={grantRole} onChange={(e) => setGrantRole(e.target.value)} style={{ width: '100%' }}>
                <option value="">Choose…</option>
                {TIER_ORDER.map((t) => { const list = (catalog ?? []).filter((r) => tierOf(r.name).tier === t); return list.length ? <optgroup key={t} label={TIER_LABEL[t]}>{list.map((r) => {
                  const has = grantEnvState && effectiveRoles(grantEnvState).some((x) => x.name === r.name)
                  return <option key={r.id} value={r.id} disabled={!!has}>{r.name}{has ? ' (already has)' : ''}</option>
                })}</optgroup> : null })}
              </select>}
              {grantRole && <div className="sub" style={{ marginTop: 4 }}>{tierOf(catalog?.find((r) => r.id === grantRole)?.name ?? '').why}</div>}
            </div>}
            <div className="row">
              <button className="btn primary" disabled={!grantRole || granting} onClick={() => void doGrant()}>{granting ? <span className="spin" /> : '＋'} {backend.canAssignRoles?.(grantEnv) ? 'Grant role' : 'Generate grant script'}</button>
              {grantEnv && <a className="btn sm" href={adminUsersUrl(grantEnv)} target="_blank" rel="noreferrer">Admin center ↗</a>}
            </div>
            {grantMsg && <div className="risk" style={{ color: grantMsg.ok ? 'var(--ok)' : 'var(--bad)' }}>{grantMsg.ok ? '✔' : '⚠'} {grantMsg.text}</div>}
            {script && <pre className="code">{script}</pre>}
            <div className="sub">Least privilege: prefer <b>Environment Maker</b> for new owners. Grant System Customizer only temporarily and remove it after the transfer.</div>
          </div>)}

        {tab === 'scripts' && (
          <div className="col" style={{ marginTop: 12 }}>
            <div className="row">
              <button className="btn sm" disabled={!states} onClick={() => setScript(rolesScript('offboard', user, states ?? []))}>🚪 Offboarding: remove all direct roles</button>
              <button className="btn sm" disabled={!other || !states} onClick={() => other && setScript(rolesScript('copy', other.p, other.states, { from: user, fromStates: states ?? [] }))}>⇄ Copy roles to compared user</button>
              <div className="spacer" />
              <button className="btn sm" disabled={!script} onClick={() => copy(script)}>Copy</button>
              <button className="btn sm" disabled={!script} onClick={() => download('security-roles.ps1', script)}>⬇ .ps1</button>
            </div>
            {script ? <pre className="code" style={{ maxHeight: '55vh' }}>{script}</pre> : <div className="empty">Pick a script above. Nothing runs from here – scripts are for change tickets and start in -WhatIf mode.</div>}
          </div>)}
      </aside>
    </>
  )
}
