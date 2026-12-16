import { useMemo, useRef, useState, type DragEvent } from 'react'
import { CATEGORIES, type Recording, type Status } from '../types'
import { audit } from '../lib/audit'
import { downloadBlob, fmtDate, fmtDuration, fmtSize, safeFileName } from '../lib/format'
import { toast } from '../lib/toast'
import { settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { confirmAsk, go, openRecording, openShare } from '../lib/ui'
import { OneDriveMenu } from '../components/OneDriveMenu'
import { SharedBadge } from '../components/ShareSheet'
import { PlaylistsPanel } from '../components/Playlists'
import { addToPlaylist, createPlaylist, playlistStore } from '../services/playlists'
import { cloudAvailable } from '../services/cloud'
import { getRecordingBlob, libraryStore, refreshLibrary, removeRecording, updateRecording, uploadRecording } from '../services/library'
import { importVideo } from '../services/recorder'
import { Icon } from '../components/Icon'
import { Empty, StatusBadge, Thumb } from '../components/common'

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
  const [bulkCol, setBulkCol] = useState('')
  const [busy, setBusy] = useState('')
  const [over, setOver] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const view = settings.view
  const collections = useMemo(() => [...new Set(lib.items.map((r) => r.collection ?? '').filter(Boolean))].sort((a, b) => a.localeCompare(b)), [lib.items])

  const tags = useMemo(() => [...new Set(lib.items.flatMap((r) => r.tags))].sort((a, b) => a.localeCompare(b)), [lib.items])
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return lib.items
      .filter((r) => (!cat || r.category === cat) && (!tag || r.tags.includes(tag)) && (!status || r.status === status) && (!col || r.collection === col) && (!favOnly || r.favorite) && (!sharedOnly || isRecentlyShared(r)))
      .filter((r) => !needle || [r.title, r.description, r.category, r.collection ?? '', ...r.tags, ...(r.transcript ?? []).map((l) => l.text)].some((s) => s.toLowerCase().includes(needle)))
      .sort(sharedOnly ? (a, b) => (b.cloud?.sharedAt ?? '').localeCompare(a.cloud?.sharedAt ?? '') : SORTS[sort].cmp)
  }, [lib.items, q, cat, tag, status, sort, col, favOnly, sharedOnly])
  const needle = q.trim().toLowerCase()
  const saidMatch = (r: Recording) => (needle ? (r.transcript ?? []).find((l) => l.text.toLowerCase().includes(needle)) : undefined)
  const filtered = !!(q || cat || tag || status || col || favOnly || sharedOnly)
  const clear = () => { setQ(''); setCat(''); setTag(''); setStatus(''); setCol(''); setFavOnly(false); setSharedOnly(false) }

  // ---- multi-select ----
  const sel = shown.filter((r) => picked.has(r.id))
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const endSelect = () => { setSelecting(false); setPicked(new Set()); setBulkCol('') }
  const open = (r: Recording) => (selecting ? toggle(r.id) : openRecording(r.id))
  const bulkDelete = async () => {
    if (!(await confirmAsk({ title: `Delete ${sel.length} recording${sel.length === 1 ? '' : 's'}?`, message: 'They are removed from OneDrive and from this device. This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return
    setBusy('delete')
    let failed = 0
    for (const r of sel) { try { await removeRecording(r.id) } catch { failed++ } }
    setBusy('')
    toast(failed ? `${sel.length - failed} deleted, ${failed} could not be deleted` : `${sel.length} recording${sel.length === 1 ? '' : 's'} deleted`, failed ? 'err' : 'ok')
    endSelect()
  }
  const bulkCollect = async () => {
    const name = bulkCol.trim()
    setBusy('collect')
    for (const r of sel) await updateRecording(r.id, { collection: name || undefined }, true)
    setBusy('')
    toast(name ? `${sel.length} added to "${name}"` : `${sel.length} removed from their collection`, 'ok')
    endSelect()
  }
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
  /** Download, Open in OneDrive, Share - on every card and row. */
  const actions = (r: Recording) => (
    <span className="card-actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
      <button className="icon-btn sm act" aria-label={`Download ${r.title}`} title="Download" onClick={() => void downloadOne(r)}><Icon name="download" size={15} /></button>
      <OneDriveMenu recs={[r]} />
      <button className="icon-btn sm act" aria-label={`Share ${r.title}`} title="Share" onClick={() => openShare(r.id)}><Icon name="share" size={15} /></button>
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

  // ---- import (button and drag & drop) ----
  const importFile = (f: File | undefined) => {
    if (!f) return
    if (!f.type.startsWith('video/') && !/\.(mp4|webm|mov|mkv|m4v)$/i.test(f.name)) { toast('That is not a video file.', 'err'); return }
    go('record')
    void importVideo(f, 'import')
  }
  const onDrop = (e: DragEvent) => { e.preventDefault(); setOver(false); importFile(e.dataTransfer.files?.[0]) }
  const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files')
  const star = (r: Recording) => (
    <button className={`icon-btn sm star${r.favorite ? ' on' : ''}`} aria-pressed={!!r.favorite} aria-label={r.favorite ? `Remove ${r.title} from favourites` : `Add ${r.title} to favourites`} title="Favourite"
      onClick={(e) => { e.stopPropagation(); void updateRecording(r.id, { favorite: !r.favorite }, true) }} onKeyDown={(e) => e.stopPropagation()}><Icon name={r.favorite ? 'starFill' : 'star'} size={16} /></button>
  )
  const check = (r: Recording) => selecting && (
    <input type="checkbox" className="pick" checked={picked.has(r.id)} aria-label={`Select ${r.title}`} onChange={() => toggle(r.id)} onClick={(e) => e.stopPropagation()} />
  )

  return (
    <div className={`page drop-zone${over ? ' over' : ''}`} onDragOver={(e) => { if (hasFiles(e)) { e.preventDefault(); setOver(true) } }} onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false) }} onDrop={onDrop}>
      {over && <div className="drop-hint" aria-hidden="true"><Icon name="upload" size={34} /><b>Drop a video to import it</b></div>}
      <input ref={fileRef} type="file" accept="video/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; importFile(f) }} />
      <div className="toolbar card">
        <div className="search">
          <Icon name="search" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title, tags, collection, transcript…" aria-label="Search recordings" />
        </div>
        <select className="input select" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Filter by category">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c}>{c}</option>)}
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
          <option value="cloud">Cloud</option>
          <option value="local">Local only</option>
          <option value="uploading">Uploading</option>
          <option value="failed">Failed</option>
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
        <button className="btn" onClick={() => fileRef.current?.click()} title="Import a video file (or drop one anywhere on this page)"><Icon name="upload" />Import</button>
        {cloudAvailable && (
          <button className="icon-btn" aria-label="Refresh from OneDrive" title="Refresh from OneDrive" disabled={lib.syncing} onClick={() => void refreshLibrary(true)}><Icon name="refresh" className={lib.syncing ? 'spin' : ''} /></button>
        )}
      </div>

      {selecting && (
        <div className="bulk card" role="region" aria-label="Bulk actions">
          <b>{sel.length} selected</b>
          <button className="link" onClick={() => setPicked(new Set(shown.map((r) => r.id)))}>Select all {shown.length}</button>
          <span className="grow" />
          <span className="bulk-col"><input className="input sm" value={bulkCol} list="bulk-cols" maxLength={40} placeholder="Collection name" aria-label="Collection name" onChange={(e) => setBulkCol(e.target.value)} />
            <datalist id="bulk-cols">{collections.map((c) => <option key={c} value={c} />)}</datalist>
            <button className="btn sm" disabled={!sel.length || !!busy} onClick={() => void bulkCollect()}><Icon name="folder" size={14} />{bulkCol.trim() ? 'Add to collection' : 'Clear collection'}</button></span>
          <span className="bulk-col"><select className="input select sm" value={bulkList} aria-label="Playlist" onChange={(e) => setBulkList(e.target.value)}>
            <option value="">New playlist</option>{lists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            <button className="btn sm" disabled={!sel.length || !!busy} onClick={bulkPlaylist}><Icon name="queue" size={14} />Add to playlist</button></span>
          <OneDriveMenu recs={sel} variant="small" label="Open in OneDrive" />
          <button className="btn sm" disabled={!sel.length || !!busy} onClick={() => void bulkDownload()}><Icon name="download" size={14} />{busy === 'download' ? 'Downloading…' : 'Download'}</button>
          <button className="btn sm danger-ghost" disabled={!sel.length || !!busy} onClick={() => void bulkDelete()}><Icon name="trash" size={14} />{busy === 'delete' ? 'Deleting…' : 'Delete'}</button>
        </div>
      )}
      {showLists && <PlaylistsPanel />}
      <div className="result-line">
        <span>{lib.loading ? 'Loading…' : `${shown.length} of ${lib.items.length} recording${lib.items.length === 1 ? '' : 's'}`}{lib.syncing ? ' · syncing with OneDrive…' : ''}{lib.mode === 'error' ? ' · showing the copy on this device' : ''}</span>
        {filtered && <button className="link" onClick={clear}>Clear filters</button>}
      </div>

      {lib.loading || (lib.syncing && lib.items.length === 0) ? (
        <div className="lib-grid">{[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="rec-card card"><div className="thumb skeleton" /><div className="sk-line skeleton" /><div className="sk-line short skeleton" /></div>)}</div>
      ) : lib.items.length === 0 ? (
        <div className="card"><Empty icon="library" title="Your library is empty" text="Recordings you save appear here with a thumbnail, tags and their storage status. You can also drop a video file anywhere on this page.">
          <button className="btn primary" onClick={() => go('record')}><span className="rec-dot" />New recording</button>
          <button className="btn" onClick={() => fileRef.current?.click()}><Icon name="upload" />Import video</button>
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
                <SharedBadge r={r} />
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
                  <td><span className="row gap6"><StatusBadge r={r} /><SharedBadge r={r} /><RetryButton r={r} /></span></td>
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
