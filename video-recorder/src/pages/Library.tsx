import { useMemo, useState } from 'react'
import { CATEGORIES, type Recording, type Status } from '../types'
import { fmtDate, fmtDuration, fmtSize } from '../lib/format'
import { settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { go, openRecording } from '../lib/ui'
import { cloudAvailable } from '../services/cloud'
import { libraryStore, refreshLibrary, uploadRecording } from '../services/library'
import { Icon } from '../components/Icon'
import { Empty, StatusBadge, Thumb } from '../components/common'

type Sort = 'newest' | 'oldest' | 'title' | 'longest' | 'largest'
const SORTS: Record<Sort, { label: string; cmp: (a: Recording, b: Recording) => number }> = {
  newest: { label: 'Newest first', cmp: (a, b) => b.createdAt.localeCompare(a.createdAt) },
  oldest: { label: 'Oldest first', cmp: (a, b) => a.createdAt.localeCompare(b.createdAt) },
  title: { label: 'Title A-Z', cmp: (a, b) => a.title.localeCompare(b.title) },
  longest: { label: 'Longest', cmp: (a, b) => b.durationMs - a.durationMs },
  largest: { label: 'Largest', cmp: (a, b) => b.size - a.size },
}

function RetryButton({ r }: { r: Recording }) {
  if (!cloudAvailable || !r.hasLocal || r.status !== 'failed') return null
  return <button className="btn sm" onClick={(e) => { e.stopPropagation(); void uploadRecording(r.id) }}><Icon name="retry" size={14} />Retry</button>
}

export function Library() {
  const lib = useStore(libraryStore)
  const settings = useStore(settingsStore)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [tag, setTag] = useState('')
  const [status, setStatus] = useState<'' | Status>('')
  const [sort, setSort] = useState<Sort>('newest')
  const view = settings.view

  const tags = useMemo(() => [...new Set(lib.items.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b)), [lib.items])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return lib.items
      .filter((r) => (!cat || r.category === cat) && (!tag || r.tags.includes(tag)) && (!status || r.status === status))
      .filter((r) => !needle || [r.title, r.description, r.category, r.owner.name, ...r.tags].some((s) => s.toLowerCase().includes(needle)))
      .sort(SORTS[sort].cmp)
  }, [lib.items, q, cat, tag, status, sort])
  const filtered = !!(q || cat || tag || status)
  const clear = () => { setQ(''); setCat(''); setTag(''); setStatus('') }

  return (
    <div className="page">
      <div className="toolbar card">
        <div className="search">
          <Icon name="search" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, description, tags…" aria-label="Search recordings" />
        </div>
        <select className="input select" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Filter by category">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select className="input select" value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Filter by tag" disabled={!tags.length}>
          <option value="">All tags</option>
          {tags.map((t) => <option key={t}>{t}</option>)}
        </select>
        <select className="input select" value={status} onChange={(e) => setStatus(e.target.value as '' | Status)} aria-label="Filter by storage status">
          <option value="">Any storage</option>
          <option value="cloud">Cloud</option>
          <option value="local">Local only</option>
          <option value="uploading">Uploading</option>
          <option value="failed">Failed</option>
        </select>
        <select className="input select" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
          {(Object.keys(SORTS) as Sort[]).map((s) => <option key={s} value={s}>{SORTS[s].label}</option>)}
        </select>
        <div className="seg icons" role="group" aria-label="View">
          <button className={view === 'grid' ? 'on' : ''} aria-pressed={view === 'grid'} aria-label="Grid view" title="Grid view" onClick={() => settingsStore.set((s) => ({ ...s, view: 'grid' }))}><Icon name="grid" /></button>
          <button className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} aria-label="List view" title="List view" onClick={() => settingsStore.set((s) => ({ ...s, view: 'list' }))}><Icon name="list" /></button>
        </div>
        {cloudAvailable && (
          <button className="icon-btn" aria-label="Refresh from OneDrive" title="Refresh from OneDrive" disabled={lib.syncing} onClick={() => void refreshLibrary(true)}><Icon name="refresh" className={lib.syncing ? 'spin' : ''} /></button>
        )}
      </div>

      <div className="result-line">
        <span>{lib.loading ? 'Loading…' : `${shown.length} of ${lib.items.length} recording${lib.items.length === 1 ? '' : 's'}`}{lib.syncing ? ' · syncing with OneDrive…' : ''}</span>
        {filtered && <button className="link" onClick={clear}>Clear filters</button>}
      </div>

      {lib.loading ? (
        <div className="lib-grid">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="rec-card card"><div className="thumb skeleton" /><div className="sk-line skeleton" /><div className="sk-line short skeleton" /></div>)}</div>
      ) : lib.items.length === 0 ? (
        <div className="card"><Empty icon="library" title="Your library is empty" text="Recordings you save appear here with a thumbnail, tags and their storage status.">
          <button className="btn primary" onClick={() => go('record')}><span className="rec-dot" />New recording</button>
        </Empty></div>
      ) : shown.length === 0 ? (
        <div className="card"><Empty icon="search" title="Nothing matches" text="No recording matches the current search and filters.">
          <button className="btn" onClick={clear}>Clear filters</button>
        </Empty></div>
      ) : view === 'grid' ? (
        <div className="lib-grid">
          {shown.map((r) => (
            <div key={r.id} className="rec-card card click" role="button" tabIndex={0} aria-label={`Open ${r.title}`}
              onClick={() => openRecording(r.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openRecording(r.id) } }}>
              <Thumb r={r} big />
              <div className="rec-title">{r.title}</div>
              <div className="rec-sub"><span>{fmtDate(r.createdAt)} · {fmtSize(r.size)}</span><span className="cat">{r.category}</span></div>
              <div className="rec-foot">
                <StatusBadge r={r} />
                <RetryButton r={r} />
                <span className="tags">{r.tags.slice(0, 3).map((t) => <span key={t} className="chip mini">{t}</span>)}{r.tags.length > 3 && <span className="chip mini">+{r.tags.length - 3}</span>}</span>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Recording</th><th>Category</th><th>Tags</th><th>Duration</th><th>Size</th><th>Date</th><th>Storage</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} tabIndex={0} onClick={() => openRecording(r.id)} onKeyDown={(e) => { if (e.key === 'Enter') openRecording(r.id) }} aria-label={`Open ${r.title}`}>
                  <td><div className="cell-title"><Thumb r={r} /><span>{r.title}</span></div></td>
                  <td>{r.category}</td>
                  <td><span className="tags">{r.tags.slice(0, 3).map((t) => <span key={t} className="chip mini">{t}</span>)}</span></td>
                  <td className="num">{fmtDuration(r.durationMs)}</td>
                  <td className="num">{fmtSize(r.size)}</td>
                  <td>{fmtDate(r.createdAt)}</td>
                  <td><span className="row gap6"><StatusBadge r={r} /><RetryButton r={r} /></span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
