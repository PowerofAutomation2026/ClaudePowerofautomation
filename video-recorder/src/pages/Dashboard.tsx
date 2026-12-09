import { useMemo } from 'react'
import { fmtDate, fmtSize } from '../lib/format'
import { useStore } from '../lib/store'
import { go, openRecording } from '../lib/ui'
import { cloudAvailable } from '../services/cloud'
import { libraryStore, userStore } from '../services/library'
import { canScreen } from '../services/recorder'
import { Icon, type IconName } from '../components/Icon'
import { Empty, StatusBadge, Thumb } from '../components/common'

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
  const hour = new Date().getHours()
  const hello = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  const first = user.name.split(/[\s,]+/)[0]
  const recent = lib.items.slice(0, 6)
  const mins = stats.minutes

  return (
    <div className="page">
      <section className="hero card">
        <div className="hero-text">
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

      <section className="card">
        <div className="card-head">
          <h2>Recent recordings</h2>
          {recent.length > 0 && <button className="btn sm" onClick={() => go('library')}>View all</button>}
        </div>
        {lib.loading ? (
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
