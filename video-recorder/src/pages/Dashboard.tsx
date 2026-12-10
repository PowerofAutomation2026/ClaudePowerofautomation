import { useMemo } from 'react'
import { fmtDate, fmtSize } from '../lib/format'
import { settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { go, openRecording } from '../lib/ui'
import { cloudAvailable } from '../services/cloud'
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

export function Dashboard() {
  const lib = useStore(libraryStore)
  const user = useStore(userStore)
  const brand = useStore(brandStore)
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
      <section className="hero card">
        <div className="hero-text">
          {(brand.logo || brand.packaged.orgName) && <div className="hero-brand"><BrandLogo size={30} /><span>{fullName()}</span></div>}
          <h1>{hello}{first ? `, ${first}` : ''}</h1>
          <p>{canScreen ? 'Record your camera, your screen, or both.' : 'Record with your camera or bring in a video.'} Recordings are saved to {cloudAvailable ? 'your OneDrive and kept on this device' : 'this device'}, ready to share.</p>
          <div className="hero-actions">
            <button className="btn primary xl" onClick={() => go('record')}><span className="rec-dot" />New recording</button>
            <button className="btn xl" onClick={() => go('library')}><Icon name="library" />Open library</button>
            {canScreen && <span className="kbd-hint">Press <kbd>R</kbd> anywhere to start</span>}
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="art-screen"><span /><span /><span /><div className="art-bubble"><Icon name="camera" size={22} /></div></div>
        </div>
      </section>

      <section className="tiles" aria-label="Statistics">
        <Tile icon="film" tone="t-violet" label="Recordings" value={String(stats.count)} sub={stats.pending ? `${stats.pending} not in the cloud yet` : stats.count ? 'All accounted for' : 'Nothing recorded yet'} />
        <Tile icon="clock" tone="t-cyan" label="Total minutes" value={mins >= 100 ? String(Math.round(mins)) : mins.toFixed(1)} sub={stats.count ? `${(mins / stats.count).toFixed(1)} min on average` : 'Across all recordings'} />
        <Tile icon="cloud" tone="t-green" label={cloudAvailable ? 'Cloud storage used' : 'Storage used'} value={fmtSize(cloudAvailable ? stats.cloudBytes : stats.localBytes)} sub={cloudAvailable ? `${stats.cloudCount} in OneDrive · ${fmtSize(stats.localBytes)} on this device` : 'On this device (Local mode)'} />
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
            <p className="hint">{cloudAvailable ? 'Video Recorder files in your OneDrive, against the budget set in Settings.' : 'Recordings kept in this browser, against the budget set in Settings.'}</p>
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
          <Empty icon="film" title="No recordings yet" text="Your latest recordings will show up here. The first one takes about ten seconds.">
            <button className="btn primary" onClick={() => go('record')}><span className="rec-dot" />Record now</button>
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
