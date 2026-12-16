import { useMemo } from 'react'
import { fmtDate, fmtSize } from '../lib/format'
import { settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { applyPreset, PRESETS } from '../lib/presets'
import { go, openRecording, openRequest } from '../lib/ui'
import { locationStore } from '../services/location'
import { cloudAvailable } from '../services/sp'
import { useSpBroken } from '../services/connector'
import { libraryStore, userStore } from '../services/library'
import { canScreen } from '../services/recorder'
import { Icon, type IconName } from '../components/Icon'
import { Empty, StatusBadge, Thumb } from '../components/common'
import { BrandLogo } from '../components/Brand'
import { brandStore, fullName } from '../lib/brand'

function Tile({ icon, label, value, sub, tone }: { icon: IconName; label: string; value: string; sub: string; tone: string }) {
  return (
    <div className="card tile">
      <div className={`tile-ic ${tone}`}><Icon name={icon} size={20} /></div>
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      <div className="tile-sub">{sub}</div>
    </div>
  )
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
/** Days in a row with at least one recording (today may still be open), the best run, and this calendar week. */
function rhythm(dates: string[], now = new Date()) {
  const days = new Set(dates.map((x) => dayKey(new Date(x))))
  const back = (n: number) => { const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return d }
  let streak = 0
  for (let i = days.has(dayKey(back(0))) ? 0 : 1; days.has(dayKey(back(i))); i++) streak++
  let best = 0, run = 0
  const sorted = [...new Set(dates.map((x) => { const d = new Date(x); d.setHours(12, 0, 0, 0); return d.getTime() }))].sort((a, b) => a - b)
  sorted.forEach((t, i) => { run = i > 0 && Math.round((t - sorted[i - 1]) / 86400_000) === 1 ? run + 1 : 1; best = Math.max(best, run) })
  const monday = back((now.getDay() + 6) % 7)
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(monday.getDate() + i); return { d, done: days.has(dayKey(d)), today: dayKey(d) === dayKey(now), future: d.getTime() > now.getTime() && dayKey(d) !== dayKey(now) } })
  const start = new Date(monday); start.setHours(0, 0, 0, 0)
  return { streak, best: Math.max(best, streak), week, weekCount: dates.filter((x) => new Date(x).getTime() >= start.getTime()).length, recordedToday: days.has(dayKey(now)) }
}

function Rhythm({ dates, minutes }: { dates: string[]; minutes: number }) {
  const goal = useStore(settingsStore).weeklyGoal
  const r = useMemo(() => rhythm(dates), [dates])
  const setGoal = (g: number) => settingsStore.set((s) => ({ ...s, weeklyGoal: Math.max(0, Math.min(14, g)) }))
  const pct = goal > 0 ? Math.min(1, r.weekCount / goal) : 0
  const C = 2 * Math.PI * 26
  const badges: { icon: IconName; label: string; got: boolean }[] = [
    { icon: 'film', label: 'First recording', got: dates.length >= 1 },
    { icon: 'flame', label: '3-day streak', got: r.best >= 3 },
    { icon: 'star', label: '10 recordings', got: dates.length >= 10 },
    { icon: 'clock', label: '60 minutes', got: minutes >= 60 },
  ]
  return (
    <section className="card rhythm" aria-label="Your recording rhythm">
      <div className={`streak${r.streak > 0 ? ' lit' : ''}`}>
        <span className="streak-ic"><Icon name="flame" size={26} /></span>
        <div><b className="num">{r.streak}</b><span>day streak</span><small>{r.streak === 0 ? 'Record today to start one' : r.recordedToday ? `Best: ${r.best} day${r.best === 1 ? '' : 's'}` : 'Record today to keep it going'}</small></div>
      </div>
      <ul className="weekdots" aria-label={`Days with a recording this week: ${r.week.filter((x) => x.done).length} of 7`}>
        {r.week.map((x) => <li key={x.d.getTime()} className={`${x.done ? 'done' : ''}${x.today ? ' today' : ''}${x.future ? ' future' : ''}`}><i>{x.done && <Icon name="check" size={12} />}</i><span>{x.d.toLocaleDateString(undefined, { weekday: 'narrow' })}</span></li>)}
      </ul>
      <div className="goal">
        {goal > 0 && (
          <svg viewBox="0 0 64 64" width="64" height="64" role="img" aria-label={`${r.weekCount} of ${goal} recordings this week`}>
            <circle cx="32" cy="32" r="26" className="goal-track" />
            <circle cx="32" cy="32" r="26" className={`goal-arc${pct >= 1 ? ' full' : ''}`} strokeDasharray={`${C * pct} ${C}`} transform="rotate(-90 32 32)" />
            <text x="32" y="37" textAnchor="middle" className="goal-num">{r.weekCount}/{goal}</text>
          </svg>
        )}
        <div>
          <b>{goal > 0 ? (pct >= 1 ? 'Weekly goal reached' : 'Weekly goal') : 'No weekly goal'}</b>
          <small>{goal > 0 ? (pct >= 1 ? 'Nicely done - see you next week.' : `${goal - r.weekCount} more this week`) : 'Set one to track your week'}</small>
          <span className="stepper" role="group" aria-label="Recordings per week goal">
            <button className="icon-btn sm" onClick={() => setGoal(goal - 1)} disabled={goal <= 0} aria-label="Lower the weekly goal">−</button>
            <span className="num">{goal}</span>
            <button className="icon-btn sm" onClick={() => setGoal(goal + 1)} disabled={goal >= 14} aria-label="Raise the weekly goal">+</button>
          </span>
        </div>
      </div>
      <ul className="badges" aria-label="Milestones">
        {badges.map((b) => <li key={b.label} className={b.got ? 'got' : ''} title={b.got ? `${b.label} - earned` : `${b.label} - not yet`}><span><Icon name={b.icon} size={16} /></span><small>{b.label}</small></li>)}
      </ul>
    </section>
  )
}

export function Dashboard() {
  const spBroken = useSpBroken()
  const lib = useStore(libraryStore)
  const user = useStore(userStore)
  const brand = useStore(brandStore)
  const loc = useStore(locationStore)
  const budgetGb = useStore(settingsStore).storageBudgetGb
  const stats = useMemo(() => {
    const items = lib.items
    const weekAgo = Date.now() - 7 * 86400_000
    const inCloud = items.filter((r) => r.status === 'cloud')
    const local = items.filter((r) => r.hasLocal)
    return {
      count: items.length,
      minutes: items.reduce((n, r) => n + r.durationMs, 0) / 60000,
      cloudBytes: inCloud.reduce((n, r) => n + r.size, 0),
      cloudCount: inCloud.length,
      localBytes: local.reduce((n, r) => n + r.size, 0),
      week: items.filter((r) => new Date(r.createdAt).getTime() >= weekAgo).length,
      pending: items.filter((r) => r.status === 'failed' || (cloudAvailable && r.status === 'local')).length,
    }
  }, [lib.items])
  const chart = useMemo(() => {
    const day0 = new Date(); day0.setHours(0, 0, 0, 0)
    const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(day0); d.setDate(d.getDate() - (13 - i)); return { d, n: 0, ms: 0 } })
    for (const r of lib.items) {
      const t = new Date(r.createdAt); t.setHours(0, 0, 0, 0)
      const i = 13 - Math.round((day0.getTime() - t.getTime()) / 86400_000)
      if (i >= 0 && i < 14) { days[i].n++; days[i].ms += r.durationMs }
    }
    return { days, max: Math.max(1, ...days.map((x) => x.n)), total: days.reduce((n, x) => n + x.n, 0) }
  }, [lib.items])
  const topTags = useMemo(() => {
    const m = new Map<string, number>()
    lib.items.forEach((r) => r.tags.forEach((t) => m.set(t, (m.get(t) ?? 0) + 1)))
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6)
  }, [lib.items])
  const dates = useMemo(() => lib.items.map((r) => r.createdAt), [lib.items])
  const usedBytes = cloudAvailable ? stats.cloudBytes : stats.localBytes
  const budget = Math.max(0.1, budgetGb) * 1024 ** 3
  const usedPct = Math.min(100, (usedBytes / budget) * 100)
  const hour = new Date().getHours()
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const first = /@/.test(user.name) ? '' : (user.name.includes(',') ? user.name.split(',')[1] ?? '' : user.name).trim().split(/\s+/)[0] ?? ''
  const recent = lib.items.slice(0, 6)
  const mins = stats.minutes

  return (
    <div className="page">
      <section className="hero card premium" data-testid="hero">
        <div className="hero-glow" aria-hidden="true" />
        <div className="hero-text">
          {(brand.logo || brand.packaged.orgName) && <div className="hero-brand"><BrandLogo size={30} /><span>{fullName()}</span></div>}
          <h1>{hello}{first ? `, ${first}` : ''}</h1>
          <p>{canScreen ? 'Record your screen in one click.' : 'Watch, share and verify your screen recordings here - recording itself needs a computer.'} {spBroken ? 'SharePoint is not usable in this app yet, so recordings are kept on this device for now.' : cloudAvailable ? (loc.loc ? <>Every recording is saved to <b>{loc.loc.siteTitle || 'SharePoint'}</b> as a permanent, verifiable record.</> : 'Every recording is saved to SharePoint as a permanent, verifiable record.') : 'Recordings are kept on this device (Local mode).'}</p>
          <div className="hero-actions">
            {canScreen
              ? <button className="btn primary xl hero-cta" onClick={() => go('record')}><span className="rec-dot" />New recording</button>
              : <button className="btn primary xl hero-cta" onClick={() => go('library')}><Icon name="library" />Open library</button>}
            {canScreen && <button className="btn xl on-hero" onClick={() => go('library')}><Icon name="library" />Open library</button>}
            <button className="btn xl on-hero" onClick={() => openRequest(true)} data-testid="request-open"><Icon name="mail" />Request a recording</button>
            {canScreen && <span className="kbd-hint">Press <kbd>R</kbd> anywhere to start</span>}
          </div>
          {canScreen && (
            <div className="hero-presets" role="group" aria-label="Start with a preset">
              {PRESETS.map((p) => <button key={p.id} className="hero-preset" data-testid={`hero-preset-${p.id}`} onClick={() => { applyPreset(p.id); go('record') }}><Icon name={p.icon} size={16} /><span><b>{p.label}</b><small>{p.hint}</small></span></button>)}
            </div>
          )}
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-screen"><span /><span /><span /><div className="art-region" /><div className="art-rec"><i />REC</div></div>
          <div className="art-seal"><Icon name="shield" size={20} /><span>Verified<small>SHA-256</small></span></div>
        </div>
      </section>

      <Rhythm dates={dates} minutes={stats.minutes} />

      <section className="tiles" aria-label="Statistics">
        <Tile icon="film" tone="t-violet" label="Recordings" value={String(stats.count)} sub={stats.pending ? `${stats.pending} not in SharePoint yet` : stats.count ? 'All accounted for' : 'Nothing recorded yet'} />
        <Tile icon="clock" tone="t-cyan" label="Total minutes" value={mins >= 100 ? String(Math.round(mins)) : mins.toFixed(1)} sub={stats.count ? `${(mins / stats.count).toFixed(1)} min on average` : 'Across all recordings'} />
        <Tile icon="cloud" tone="t-green" label={cloudAvailable ? 'In SharePoint' : 'Storage used'} value={fmtSize(cloudAvailable ? stats.cloudBytes : stats.localBytes)} sub={cloudAvailable ? `${stats.cloudCount} permanent record${stats.cloudCount === 1 ? '' : 's'} · ${fmtSize(stats.localBytes)} cached on this device` : 'On this device (Local mode)'} />
        <Tile icon="calendar" tone="t-amber" label="This week" value={String(stats.week)} sub="Recorded in the last 7 days" />
      </section>

      <section className="dash-row">
        <div className="card">
          <div className="card-head"><h2>Last 14 days</h2><span className="hint">{chart.total} recording{chart.total === 1 ? '' : 's'}</span></div>
          <svg className="bars" viewBox="0 0 560 150" role="img" aria-label={`Recordings per day over the last 14 days, ${chart.total} in total`} preserveAspectRatio="none">
            <line x1="0" y1="118.5" x2="560" y2="118.5" className="bars-axis" />
            {chart.days.map((x, i) => {
              const h = x.n ? Math.max(6, (x.n / chart.max) * 96) : 0
              const today = i === 13
              return (
                <g key={i}>
                  <title>{`${x.d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}: ${x.n} recording${x.n === 1 ? '' : 's'}${x.n ? `, ${(x.ms / 60000).toFixed(1)} min` : ''}`}</title>
                  <rect x={i * 40 + 4} y="8" width="32" height="110" className="bars-hit" />
                  {x.n > 0 ? <rect x={i * 40 + 10} y={118 - h} width="20" height={h} rx="4" className={`bars-bar${today ? ' today' : ''}`} /> : <rect x={i * 40 + 10} y="115" width="20" height="3" rx="1.5" className="bars-zero" />}
                  {x.n > 0 && <text x={i * 40 + 20} y={118 - h - 5} className="bars-val">{x.n}</text>}
                  <text x={i * 40 + 20} y="138" className={`bars-lbl${today ? ' today' : ''}`}>{today ? 'Today' : i % 2 === 1 ? x.d.getDate() : ''}</text>
                </g>
              )
            })}
          </svg>
        </div>
        <div className="card dash-side">
          <div>
            <div className="card-head"><h2>Storage</h2><span className="hint">{fmtSize(usedBytes)} of {budgetGb} GB</span></div>
            <div className={`gauge${usedPct > 90 ? ' hot' : ''}`} role="img" aria-label={`${usedPct.toFixed(0)} percent of the storage budget used`}><i style={{ width: `${Math.max(usedBytes ? 1.5 : 0, usedPct)}%` }} /></div>
            <p className="hint">{cloudAvailable ? 'Your recordings in SharePoint, against the guide value set in Settings.' : 'Recordings kept in this browser, against the budget set in Settings.'}</p>
          </div>
          <div>
            <div className="card-head"><h2>Top tags</h2></div>
            {topTags.length ? <ul className="toptags">{topTags.map(([t, n]) => <li key={t}><span className="chip">{t}</span><span className="tt-bar"><i style={{ width: `${(n / topTags[0][1]) * 100}%` }} /></span><span className="num">{n}</span></li>)}</ul> : <p className="hint">Tag your recordings when you save them and the most used tags show up here.</p>}
          </div>
        </div>
      </section>

      <section className="card">
        <div className="card-head">
          <h2>Recent recordings</h2>
          {recent.length > 0 && <button className="btn sm" onClick={() => go('library')}>View all</button>}
        </div>
        {lib.loading || (lib.syncing && lib.items.length === 0) ? (
          <div className="recent-grid">{[0, 1, 2].map((i) => <div key={i} className="rec-card"><div className="thumb skeleton" /><div className="sk-line skeleton" /><div className="sk-line short skeleton" /></div>)}</div>
        ) : recent.length === 0 ? (
          <Empty icon="film" title="No recordings yet" text={canScreen ? 'Your latest recordings will show up here. The first one takes about ten seconds.' : 'Your latest recordings will show up here once you record on a computer.'}>
            {canScreen && <button className="btn primary" onClick={() => go('record')}><span className="rec-dot" />Record now</button>}
          </Empty>
        ) : (
          <div className="recent-grid">
            {recent.map((r) => (
              <button key={r.id} className="rec-card" onClick={() => openRecording(r.id)} aria-label={`Open ${r.title}`}>
                <Thumb r={r} />
                <div className="rec-title">{r.title}</div>
                <div className="rec-sub"><span>{fmtDate(r.createdAt)}</span><StatusBadge r={r} /></div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
