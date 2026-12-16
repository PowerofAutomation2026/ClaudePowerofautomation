import { useEffect, useState } from 'react'
import type { Playlist, Recording } from '../types'
import { audit } from '../lib/audit'
import { copyText, fmtDuration } from '../lib/format'
import { fullName } from '../lib/brand'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { confirmAsk, openRecording, playPlaylist, uiStore } from '../lib/ui'
import { cloudAvailable } from '../services/cloud'
import { bound } from '../services/connector'
import { getRecordingBlob, getShareLink, libraryStore } from '../services/library'
import { createPlaylist, deletePlaylist, moveInPlaylist, playlistStore, playlistText, removeFromPlaylist, renamePlaylist } from '../services/playlists'
import { Icon } from './Icon'
import { BlobPlayer, Empty, Modal, Thumb } from './common'

const rowsOf = (p: Playlist, recs: Recording[]) => p.items.map((id) => recs.find((r) => r.id === id)).filter((r): r is Recording => !!r)

/** Collects a sharing link for every item that is in OneDrive; items that cannot be linked are listed by title only. */
async function linksFor(rows: Recording[]): Promise<{ links: Record<string, string>; failed: string[] }> {
  const links: Record<string, string> = {}; const failed: string[] = []
  for (const r of rows) {
    if (r.cloud?.shareUrl) { links[r.id] = r.cloud.shareUrl; continue }
    if (!cloudAvailable || !r.cloud?.fileId || !bound('shareLink')) { failed.push(`${r.title} (not in OneDrive)`); continue }
    try { links[r.id] = await getShareLink(r.id) } catch (e) { failed.push(`${r.title}: ${String((e as Error)?.message ?? e).slice(0, 160)}`) }
  }
  return { links, failed }
}

export function PlaylistsPanel() {
  const lists = useStore(playlistStore)
  const recs = useStore(libraryStore).items
  const [openId, setOpenId] = useState<string | null>(lists[0]?.id ?? null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState('')
  const cur = lists.find((p) => p.id === openId) ?? lists[0]
  const rows = cur ? rowsOf(cur, recs) : []
  const add = () => { const p = createPlaylist(name || `Playlist ${lists.length + 1}`); setName(''); setOpenId(p.id) }
  const share = async (how: 'text' | 'mail') => {
    if (!cur) return
    setBusy(how); setProblem('')
    try {
      const { links, failed } = await linksFor(rows)
      const { text, html } = playlistText(cur, recs, links)
      if (how === 'mail') window.location.href = `mailto:?subject=${encodeURIComponent(`Playlist: ${cur.name}`)}&body=${encodeURIComponent(`${text}\n\nShared with ${fullName()}`)}`
      else {
        let ok = false
        try { await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]); ok = true } catch { ok = await copyText(text) }
        toast(ok ? `Playlist copied - ${Object.keys(links).length} of ${rows.length} with a link` : 'Copy was blocked by the browser', ok ? 'ok' : 'err')
      }
      audit('shared', `Playlist ${cur.name}`, `${rows.length} recordings, ${Object.keys(links).length} links (${how === 'mail' ? 'e-mail draft' : 'copied'})`)
      if (failed.length) setProblem(`${failed.length} item${failed.length === 1 ? ' has' : 's have'} no link: ${failed.join(' | ')}`)
    } finally { setBusy('') }
  }
  const remove = async () => { if (cur && await confirmAsk({ title: `Delete the playlist "${cur.name}"?`, message: 'Only the playlist is deleted. The recordings stay in your library.', confirmLabel: 'Delete playlist', danger: true })) { deletePlaylist(cur.id); setOpenId(null) } }
  return (
    <div className="card playlists" data-testid="playlists">
      <div className="pl-side">
        <div className="card-head"><h2><Icon name="queue" />Playlists</h2></div>
        <ul className="pl-list">
          {lists.map((p) => <li key={p.id}><button className={`pl-item${cur?.id === p.id ? ' on' : ''}`} onClick={() => setOpenId(p.id)}><b>{p.name}</b><small>{rowsOf(p, recs).length} video{rowsOf(p, recs).length === 1 ? '' : 's'}</small></button></li>)}
        </ul>
        <div className="link-row"><input className="input sm" value={name} maxLength={60} placeholder="New playlist name" aria-label="New playlist name" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
          <button className="btn sm" onClick={add}><Icon name="plus" size={14} />Create</button></div>
      </div>
      <div className="pl-main">
        {!cur ? <Empty icon="queue" title="No playlist yet" text='Create one here, or pick recordings with "Select" in the library and choose "Add to playlist". A playlist plays back-to-back and can be shared as a list of links.' /> : (
          <>
            <div className="row between wrap gap6">
              <input className="input pl-name" value={cur.name} maxLength={60} aria-label="Playlist name" onChange={(e) => renamePlaylist(cur.id, e.target.value)} />
              <div className="row gap6 wrap">
                <button className="btn primary" disabled={!rows.length} onClick={() => playPlaylist(cur.id, 0)}><Icon name="play" />Play all<span className="num dim-on"> · {fmtDuration(rows.reduce((n, r) => n + r.durationMs, 0))}</span></button>
                <button className="btn" disabled={!rows.length || !!busy} onClick={() => void share('text')}><Icon name="copy" />{busy === 'text' ? 'Collecting links…' : 'Copy as list of links'}</button>
                <button className="btn" disabled={!rows.length || !!busy} onClick={() => void share('mail')}><Icon name="mail" />{busy === 'mail' ? 'Collecting links…' : 'E-mail'}</button>
                <button className="icon-btn" aria-label="Delete this playlist" title="Delete playlist" onClick={() => void remove()}><Icon name="trash" /></button>
              </div>
            </div>
            {problem && <p className="note err" role="alert"><Icon name="alert" size={15} />{problem}</p>}
            {rows.length === 0 ? <p className="hint pad-top">This playlist is empty. In the library, press "Select", tick recordings and choose "Add to playlist".</p> : (
              <ol className="pl-rows">
                {rows.map((r, i) => (
                  <li key={r.id}>
                    <span className="pl-n num">{i + 1}</span>
                    <button className="pl-open" onClick={() => playPlaylist(cur.id, i)} aria-label={`Play ${r.title}`}><Thumb r={r} /><span><b>{r.title}</b><small>{fmtDuration(r.durationMs)}{r.cloud?.shareUrl ? ' · shared' : r.cloud ? '' : ' · local only'}</small></span></button>
                    <button className="icon-btn sm" disabled={i === 0} aria-label={`Move ${r.title} up`} onClick={() => moveInPlaylist(cur.id, cur.items.indexOf(r.id), -1)}><Icon name="up" size={14} /></button>
                    <button className="icon-btn sm" disabled={i === rows.length - 1} aria-label={`Move ${r.title} down`} onClick={() => moveInPlaylist(cur.id, cur.items.indexOf(r.id), 1)}><Icon name="down" size={14} /></button>
                    <button className="icon-btn sm" aria-label={`Remove ${r.title} from the playlist`} onClick={() => removeFromPlaylist(cur.id, r.id)}><Icon name="x" size={14} /></button>
                  </li>
                ))}
              </ol>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** Plays a playlist back-to-back with auto-advance. */
export function PlaylistPlayer() {
  const playing = useStore(uiStore).playing
  const lists = useStore(playlistStore)
  const recs = useStore(libraryStore).items
  const p = lists.find((x) => x.id === playing?.playlist)
  const rows = p ? rowsOf(p, recs) : []
  const i = Math.min(playing?.index ?? 0, Math.max(0, rows.length - 1))
  const r = rows[i]
  const [blob, setBlob] = useState<Blob | null>(null)
  const [err, setErr] = useState('')
  const [auto, setAuto] = useState(true)
  useEffect(() => {
    if (!r) return
    let live = true
    setBlob(null); setErr('')
    getRecordingBlob(r.id).then((b) => { if (live) setBlob(b) }, (e) => { if (live) setErr(String((e as Error)?.message ?? e)) })
    return () => { live = false }
  }, [r?.id])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!p || !r) return null
  const goTo = (n: number) => playPlaylist(p.id, n)
  const ended = () => { if (auto && i < rows.length - 1) goTo(i + 1); else if (i === rows.length - 1) toast(`End of "${p.name}"`, 'ok') }
  return (
    <Modal wide title={<span className="row gap6"><Icon name="queue" />{p.name}<span className="hint"> · {i + 1} of {rows.length}</span></span>} onClose={() => playPlaylist(null)} labelId="plp-title">
      <div className="player-layout plp" data-testid="playlist-player" data-index={i}>
        <div className="player-col">
          <div className="player-frame">
            {blob ? <BlobPlayer key={r.id} blob={blob} autoPlay onEnded={ended} /> : err
              ? <div className="player-msg"><Icon name="alert" size={26} /><p>{err}</p>{i < rows.length - 1 && <button className="btn sm" onClick={() => goTo(i + 1)}>Skip to the next</button>}</div>
              : <div className="player-msg"><div className="spinner" /><p>{r.hasLocal ? 'Loading…' : 'Downloading from OneDrive…'}</p></div>}
          </div>
          <div className="row between wrap gap6">
            <div><b className="plp-title">{r.title}</b><div className="hint">{fmtDuration(r.durationMs)}{r.description ? ` · ${r.description.slice(0, 120)}` : ''}</div></div>
            <div className="row gap6">
              <button className="btn sm" disabled={i === 0} onClick={() => goTo(i - 1)}><Icon name="return" size={14} />Previous</button>
              <button className="btn sm" disabled={i >= rows.length - 1} onClick={() => goTo(i + 1)} data-testid="plp-next"><Icon name="skip" size={14} />Next</button>
              <button className="btn sm" onClick={() => { playPlaylist(null); openRecording(r.id) }}><Icon name="external" size={14} />Open details</button>
            </div>
          </div>
        </div>
        <div className="player-side">
          <label className="switch-row"><span className="switch-text"><span className="switch-label">Auto-advance</span><span className="hint">Play the next video when this one ends</span></span><input type="checkbox" role="switch" className="switch" checked={auto} onChange={(e) => setAuto(e.target.checked)} /></label>
          <ol className="pl-rows queue">
            {rows.map((x, n) => <li key={x.id} className={n === i ? 'on' : ''}><span className="pl-n num">{n === i ? <Icon name="play" size={12} /> : n + 1}</span><button className="pl-open" onClick={() => goTo(n)} aria-current={n === i}><Thumb r={x} /><span><b>{x.title}</b><small>{fmtDuration(x.durationMs)}</small></span></button></li>)}
          </ol>
        </div>
      </div>
    </Modal>
  )
}
