import { useMemo, useState } from 'react'
import { CATEGORIES, MODE_LABEL, type RecMode, type Recording, type Status } from '../types'
import { audit } from '../lib/audit'
import { downloadBlob, fmtDate, fmtDuration, fmtSize, safeFileName } from '../lib/format'
import { toast } from '../lib/toast'
import { settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { go, openCertificate, openRecording, openShare } from '../lib/ui'
import { LabelBadge, OpenInSharePoint } from '../components/SharePointLinks'
import { SharedBadge } from '../components/ShareSheet'
import { PlaylistsPanel } from '../components/Playlists'
import { addToPlaylist, createPlaylist, playlistStore } from '../services/playlists'
import { cloudAvailable } from '../services/sp'
import { getRecordingBlob, libraryStore, refreshLibrary, toggleFavorite, uploadRecording } from '../services/library'
import { Icon } from '../components/Icon'
import { Empty, ModeBadge, StatusBadge, Thumb } from '../components/common'

type Sort = 'newest' | 'oldest' | 'title' | 'longest' | 'shortest' | 'largest' | 'smallest'
const SORTS: Record<Sort, { label: string; cmp: (a: Recording, b: Recording) => number }> = {
  newest: { label: 'Newest first', cmp: (a, b) => b.createdAt.localeCompare(a.createdAt) },
  oldest: { label: 'Oldest first', cmp: (a, b) => a.createdAt.localeCompare(b.createdAt) },
  title: { label: 'Title A-Z', cmp: (a, b) => a.title.localeCompare(b.title) },
  longest: { label: 'Longest', cmp: (a, b) => b.durationMs - a.durationMs },
  shortest: { label: 'Shortest', cmp: (a, b) => a.durationMs - b.durationMs },
  largest: { label: 'Largest', cmp: (a, b) => b.size - a.size },
  smallest: { label: 'Smallest', cmp: (a, b) => a.size - b.size },
}

const isRecentlyShared = (r: Recording) => !!r.cloud?.sharedAt && Date.now() - new Date(r.cloud.sharedAt).getTime() < 30 * 86400_000

function RetryButton({ r }: { r: Recording }) {
  if (!cloudAvailable || !r.hasLocal || r.status !== 'failed') return null
  return <button className="btn sm" onClick={(e) => { e.stopPropagation(); void uploadRecording(r.id) }}><Icon name="retry" size={14} />Retry</button>
}

export function Library() {
  const lib = useStore(libraryStore)
  const settings = useStore(settingsStore)
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [mode, setMode] = useState('')
  const [tag, setTag] = useState('')
  const [status, setStatus] = useState<'' | Status>('')
  const [sort, setSort] = useState<Sort>('newest')
  const [col, setCol] = useState('')
  const [favOnly, setFavOnly] = useState(false)
  const [sharedOnly, setSharedOnly] = useState(false)
  const [showLists, setShowLists] = useState(false)
  const [bulkList, setBulkList] = useState('')
  const lists = useStore(playlistStore)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [selecting, setSelecting] = useState(false)
  const [busy, setBusy] = useState('')
  const view = settings.view
  const collections = useMemo(() => [...new Set(lib.items.map((r) => r.collection ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b)), [lib.items])

  const tags = useMemo(() => [...new Set(lib.items.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b)), [lib.items])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return lib.items
      .filter((r) => (!cat || r.category === cat) && (!mode || (r.mode ?? 'standard') === mode) && (!tag || r.tags.includes(tag)) && (!status || r.status === status) && (!col || r.collection === col) && (!favOnly || r.favorite) && (!sharedOnly || isRecentlyShared(r)))
      .filter((r) => !needle || [r.title, r.description, r.category, r.collection ?? '', ...r.tags, ...(r.transcript ?? []).map((l) => l.text)].some((s) => s.toLowerCase().includes(needle)))
      .sort(sharedOnly ? (a, b) => (b.cloud?.sharedAt ?? '').localeCompare(a.cloud?.sharedAt ?? '') : SORTS[sort].cmp)
  }, [lib.items, q, cat, mode, tag, status, sort, col, favOnly, sharedOnly])
  const needle = q.trim().toLowerCase()
  const saidMatch = (r: Recording) => (needle ? (r.transcript ?? []).find((l) => l.text.toLowerCase().includes(needle)) : undefined)
  const filtered = !!(q || cat || mode || tag || status || col || favOnly || sharedOnly)
  const clear = () => { setQ(''); setCat(''); setMode(''); setTag(''); setStatus(''); setCol(''); setFavOnly(false); setSharedOnly(false) }

  // ---- multi-select ----
  const sel = shown.filter((r) => picked.has(r.id))
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const endSelect = () => { setSelecting(false); setPicked(new Set()) }
  const open = (r: Recording) => (selecting ? toggle(r.id) : openRecording(r.id))
  const bulkPlaylist = () => {
    const ids = sel.map((r) => r.id)
    const existing = lists.find((p) => p.id === bulkList)
    const name = existing ? existing.name : createPlaylist(bulkList === '+new' || !bulkList ? `Playlist ${lists.length + 1}` : bulkList, ids).name
    if (existing) addToPlaylist(existing.id, ids)
    toast(`${ids.length} added to the playlist "${name}"`, 'ok')
    endSelect(); setShowLists(true)
  }
  const downloadOne = async (r: Recording) => {
    try { const b = await getRecordingBlob(r.id); downloadBlob(b, `${safeFileName(r.title)}.${r.ext}`); audit('downloaded', r.title, fmtSize(b.size)) }
    catch (e) { toast(`Could not download "${r.title}": ${String((e as Error)?.message ?? e)}`, 'err') }
  }
  /** Download, Open in SharePoint, Share, Certificate - on every card and row. There is no delete and no edit: saved recordings are permanent records. */
  const actions = (r: Recording) => (
    <span className="card-actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <button className="icon-btn sm act" aria-label={`Download ${r.title}`} title="Download" onClick={() => void downloadOne(r)}><Icon name="download" size={15} /></button>
      <OpenInSharePoint r={r} />
      <button className="icon-btn sm act" aria-label={`Share ${r.title}`} title="Share" onClick={() => openShare(r.id)}><Icon name="share" size={15} /></button>
      <button className="icon-btn sm act" aria-label={`Record certificate for ${r.title}`} title="Record certificate" onClick={() => openCertificate(r.id)}><Icon name="cert" size={15} /></button>
    </span>
  )
  const bulkDownload = async () => {
    setBusy('download')
    let failed = 0
    for (const r of sel) {
      try { const b = await getRecordingBlob(r.id); downloadBlob(b, `${safeFileName(r.title)}.${r.ext}`); audit('downloaded', r.title, fmtSize(b.size)); await new Promise((res) => setTimeout(res, 350)) }
      catch { failed++ }
    }
    setBusy('')
    if (failed) toast(`${failed} recording${failed === 1 ? '' : 's'} could not be downloaded`, 'err')
  }

  const star = (r: Recording) => (
    <button className={`icon-btn sm star${r.favorite ? ' on' : ''}`} aria-pressed={!!r.favorite} aria-label={r.favorite ? `Remove ${r.title} from favourites` : `Add ${r.title} to favourites`} title="Favourite"
      onClick={(e) => { e.stopPropagation(); void toggleFavorite(r.id) }} onKeyDown={(e) => e.stopPropagation()}><Icon name={r.favorite ? 'starFill' : 'star'} size={16} /></button>
  )
  const check = (r: Recording) => selecting && (
    <input type="checkbox" className="pick" checked={picked.has(r.id)} aria-label={`Select ${r.title}`} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} />
  )

  return (
    <div className="page">
      <div className="toolbar card">
        <div className="search">
          <Icon name="search" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, tags, collection, transcript…" aria-label="Search recordings" />
        </div>
        <select className="input select" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Filter by category">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select className="input select" value={mode} onChange={(e) => setMode(e.target.value)} aria-label="Filter by recording mode" data-testid="mode-filter">
          <option value="">All modes</option>
          {(Object.keys(MODE_LABEL) as RecMode[]).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
        </select>
        <select className="input select" value={tag} onChange={(e) => setTag(e.target.value)} aria-label="Filter by tag" disabled={!tags.length}>
          <option value="">All tags</option>
          {tags.map((t) => <option key={t}>{t}</option>)}
        </select>
        {collections.length > 0 && (
          <select className="input select" value={col} onChange={(e) => setCol(e.target.value)} aria-label="Filter by collection">
            <option value="">All collections</option>
            {collections.map((c) => <option key={c}>{c}</option>)}
          </select>
        )}
        <select className="input select" value={status} onChange={(e) => setStatus(e.target.value as '' | Status)} aria-label="Filter by storage status">
          <option value="">Any storage</option>
          <option value="cloud">In SharePoint</option>
          <option value="local">This device only</option>
          <option value="uploading">Saving</option>
          <option value="failed">Not saved yet</option>
        </select>
        <select className="input select" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
          {(Object.keys(SORTS) as Sort[]).map((s) => <option key={s} value={s}>{SORTS[s].label}</option>)}
        </select>
        <button className={`btn chip-btn${sharedOnly ? ' active' : ''}`} aria-pressed={sharedOnly} title="Recordings you shared in the last 30 days, most recent first" onClick={() => setSharedOnly((v) => !v)}><Icon name="users" size={15} />Recently shared</button>
        <button className={`icon-btn star${favOnly ? ' on' : ''}`} aria-pressed={favOnly} aria-label="Show favourites only" title="Favourites only" onClick={() => setFavOnly((v) => !v)}><Icon name={favOnly ? 'starFill' : 'star'} /></button>
        <div className="seg icons" role="group" aria-label="View">
          <button className={view === 'grid' ? 'on' : ''} aria-pressed={view === 'grid'} aria-label="Grid view" title="Grid view" onClick={() => settingsStore.set((s) => ({ ...s, view: 'grid' }))}><Icon name="grid" /></button>
          <button className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} aria-label="List view" title="List view" onClick={() => settingsStore.set((s) => ({ ...s, view: 'list' }))}><Icon name="list" /></button>
        </div>
        <button className={`btn${selecting ? ' active' : ''}`} aria-pressed={selecting} onClick={() => (selecting ? endSelect() : setSelecting(true))} disabled={!lib.items.length}><Icon name="check" />{selecting ? 'Done' : 'Select'}</button>
        <button className={`btn${showLists ? ' active' : ''}`} aria-pressed={showLists} onClick={() => setShowLists((v) => !v)}><Icon name="queue" />Playlists{lists.length ? ` (${lists.length})` : ''}</button>
        {cloudAvailable && (
          <button className="icon-btn" aria-label="Refresh from SharePoint" title="Refresh from SharePoint" disabled={lib.syncing} onClick={() => void refreshLibrary(true)}><Icon name="refresh" className={lib.syncing ? 'spin' : ''} /></button>
        )}
      </div>

      {selecting && (
        <div className="bulk card" role="region" aria-label="Bulk actions">
          <b>{sel.length} selected</b>
          <button className="link" onClick={() => setPicked(new Set(shown.map((r) => r.id)))}>Select all {shown.length}</button>
          <span className="grow" />
          <span className="bulk-col"><select className="input select sm" value={bulkList} aria-label="Playlist" onChange={(e) => setBulkList(e.target.value)}>
            <option value="">New playlist</option>{lists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <button className="btn sm" disabled={!sel.length || !!busy} onClick={bulkPlaylist}><Icon name="queue" size={14} />Add to playlist</button></span>
          <button className="btn sm" disabled={!sel.length || !!busy} onClick={() => void bulkDownload()}><Icon name="download" size={14} />{busy === 'download' ? 'Downloading…' : 'Download'}</button>
        </div>
      )}
      {showLists && <PlaylistsPanel />}
      <div className="result-line">
        <span>{lib.loading ? 'Loading…' : `${shown.length} of ${lib.items.length} recording${lib.items.length === 1 ? '' : 's'}`}{lib.syncing ? ' · syncing with SharePoint…' : ''}{lib.mode === 'error' ? ' · showing the copy on this device' : ''}</span>
        {filtered && <button className="link" onClick={clear}>Clear filters</button>}
      </div>

      {lib.loading || (lib.syncing && lib.items.length === 0) ? (
        <div className="lib-grid">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="rec-card card"><div className="thumb skeleton" /><div className="sk-line skeleton" /><div className="sk-line short skeleton" /></div>)}</div>
      ) : lib.items.length === 0 ? (
        <div className="card"><Empty icon="library" title="Your library is empty" text="Recordings you save appear here. Each one is a permanent record: it can be watched, shared and verified, but not changed or deleted from the app.">
          <button className="btn primary" onClick={() => go('record')}><span className="rec-dot" />New recording</button>
        </Empty></div>
      ) : shown.length === 0 ? (
        <div className="card"><Empty icon="search" title="Nothing matches" text="No recording matches the current search and filters.">
          <button className="btn" onClick={clear}>Clear filters</button>
        </Empty></div>
      ) : view === 'grid' ? (
        <div className="lib-grid">
          {shown.map((r) => (
            <div key={r.id} className={`rec-card card click${picked.has(r.id) ? ' picked' : ''}`} role="button" tabIndex={0} aria-label={`${selecting ? 'Select' : 'Open'} ${r.title}`}
              onClick={() => open(r)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(r) } }}>
              <div className="thumb-wrap"><Thumb r={r} big />{check(r)}<span className="card-star">{star(r)}</span></div>
              <div className="rec-title">{r.title}</div>
              <div className="rec-sub"><span>{fmtDate(r.createdAt)} · {fmtSize(r.size)}</span><span className="cat">{r.collection ? <><Icon name="folder" size={12} /> {r.collection}</> : r.category}</span></div>
              {saidMatch(r) && <div className="said"><Icon name="captions" size={13} /><span className="num">{fmtDuration(saidMatch(r)!.t)}</span> “{saidMatch(r)!.text}”</div>}
              <div className="rec-foot">
                <StatusBadge r={r} />
                <ModeBadge r={r} />
                <SharedBadge r={r} />
                <LabelBadge r={r} />
                <RetryButton r={r} />
                <span className="tags">{r.tags.slice(0, 3).map((t) => <span key={t} className="chip mini">{t}</span>)}{r.tags.length > 3 && <span className="chip mini">+{r.tags.length - 3}</span>}</span>
              </div>
              <div className="rec-actions">{r.replyTo && <span className="chip mini" title="This is a video reply"><Icon name="reply" size={11} /> Reply</span>}<span className="grow" />{actions(r)}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="card table-wrap">
          <table className="table">
            <thead><tr><th>Recording</th><th>Collection</th><th>Category</th><th>Tags</th><th>Duration</th><th>Size</th><th>Date</th><th>Storage</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} tabIndex={0} className={picked.has(r.id) ? 'picked' : ''} onClick={() => open(r)} onKeyDown={(e) => { if (e.key === 'Enter') open(r) }} aria-label={`${selecting ? 'Select' : 'Open'} ${r.title}`}>
                  <td><div className="cell-title">{check(r)}{star(r)}<Thumb r={r} /><span>{r.title}</span></div></td>
                  <td>{r.collection ?? ''}</td>
                  <td>{r.category}</td>
                  <td><span className="tags">{r.tags.slice(0, 3).map((t) => <span key={t} className="chip mini">{t}</span>)}</span></td>
                  <td className="num">{fmtDuration(r.durationMs)}</td>
                  <td className="num">{fmtSize(r.size)}</td>
                  <td>{fmtDate(r.createdAt)}</td>
                  <td><span className="row gap6"><StatusBadge r={r} /><ModeBadge r={r} /><SharedBadge r={r} /><LabelBadge r={r} /><RetryButton r={r} /></span></td>
                  <td>{actions(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
