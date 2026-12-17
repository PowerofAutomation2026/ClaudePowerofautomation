import { useEffect, useRef, useState } from 'react'
import type { Note, Recording } from '../types'
import { audit } from '../lib/audit'
import { downloadBlob, fmtDate, fmtDuration, fmtSize, newId, safeFileName } from '../lib/format'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { contextStore, go, openCertificate, openRecording, openShare, uiStore } from '../lib/ui'
import { shortHash } from '../lib/hash'
import { LabelBadge, OpenInSharePoint } from './SharePointLinks'
import { SharedBadge } from './ShareSheet'
import { exportGif, type GifJob } from '../services/gif'
import { cloudAvailable } from '../services/sp'
import { isMobile } from '../services/recorder'
import { addNote as appendNote, getRecordingBlob, libraryStore, PlaybackError, sharePointUrl, toggleFavorite, uploadRecording, verifyIntegrity, type Integrity } from '../services/library'
import { Icon } from './Icon'
import { BlobPlayer, Modal, StatusBadge, Thumb } from './common'

const errText = (e: unknown) => String((e as Error)?.message ?? e)
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const REACTIONS = ['👍', '⭐', '❓', '💡', '✅']

export function PlayerModal({ id }: { id: string }) {
  const lib = useStore(libraryStore)
  const r = lib.items.find((x) => x.id === id)
  const [blob, setBlob] = useState<Blob | null>(null)
  const [loadErr, setLoadErr] = useState('')
  const [step, setStep] = useState('')
  const [playErr, setPlayErr] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [integrity, setIntegrity] = useState<{ state: Integrity | 'checking'; actual: string }>({ state: 'checking', actual: '' })
  const [busy, setBusy] = useState('')
  const [speed, setSpeed] = useState(1)
  const [pos, setPos] = useState(0)
  const [tab, setTab] = useState<'details' | 'notes' | 'transcript'>('details')
  const [noteText, setNoteText] = useState('')
  const [gif, setGif] = useState<{ open: boolean; len: number; p: number; job: GifJob | null }>({ open: false, len: 5, p: 0, job: null })
  const gifJob = useRef<GifJob | null>(null)
  useEffect(() => () => { gifJob.current?.cancel() }, [])
  const [tq, setTq] = useState('')
  const video = useRef<HTMLVideoElement | null>(null)
  const frame = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let live = true
    setBlob(null); setLoadErr(''); setPlayErr(''); setStep(''); setIntegrity({ state: 'checking', actual: '' })
    getRecordingBlob(id, (t) => { if (live) setStep(t) }).then((b) => {
      if (!live) return
      setBlob(b)
      // Re-hash what is about to be played and compare it with the SHA-256 sealed into the record.
      void verifyIntegrity(id, b).then((v) => { if (live) setIntegrity(v) }, () => { if (live) setIntegrity({ state: 'unknown', actual: '' }) })
    }, (e) => { if (live) setIntegrity({ state: 'unknown', actual: '' }); if (live) setLoadErr((e instanceof PlaybackError ? e.message : errText(e)) || 'The video could not be loaded.') })
    return () => { live = false }
  }, [id, attempt])
  useEffect(() => { if (!r) openRecording(null) }, [r])
  useEffect(() => { if (video.current) video.current.playbackRate = speed }, [speed, blob])

  // Player keys: space / K play-pause, J / L and arrows seek, F fullscreen, < > speed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const v = video.current
      const t = e.target as HTMLElement | null
      if (uiStore.get().shareId || uiStore.get().certId) return
      if (!v || e.ctrlKey || e.metaKey || e.altKey || (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.tagName === 'BUTTON' || t.tagName === 'A' || t.isContentEditable))) return
      const k = e.key.toLowerCase()
      const seek = (d: number) => { v.currentTime = Math.max(0, Math.min(Number.isFinite(v.duration) ? v.duration : 1e9, v.currentTime + d)) }
      if (k === ' ' || k === 'k') { if (t === v && k === ' ') return; e.preventDefault(); if (v.paused) void v.play().catch(() => undefined); else v.pause() }
      else if (k === 'j') { e.preventDefault(); seek(-10) }
      else if (k === 'l') { e.preventDefault(); seek(10) }
      else if (k === 'arrowleft') { e.preventDefault(); seek(-5) }
      else if (k === 'arrowright') { e.preventDefault(); seek(5) }
      else if (k === 'f') { e.preventDefault(); if (document.fullscreenElement) void document.exitFullscreen(); else void (frame.current ?? v).requestFullscreen?.().catch(() => undefined) }
      else if (k === '>' || k === '.') setSpeed((sp) => SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(sp) + 1)])
      else if (k === '<' || k === ',') setSpeed((sp) => SPEEDS[Math.max(0, SPEEDS.indexOf(sp) - 1)])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  if (!r) return null

  const close = () => openRecording(null)
  const spLink = sharePointUrl(id)
  const download = async () => {
    setBusy('download')
    try {
      const b = blob ?? (await getRecordingBlob(r.id))
      downloadBlob(b, `${safeFileName(r.title)}.${r.ext}`)
      audit('downloaded', r.title, fmtSize(b.size))
    } catch (e) { toast(errText(e), 'err') } finally { setBusy('') }
  }
  const seekTo = (ms: number) => { const v = video.current; if (!v) return; v.currentTime = ms / 1000; setPos(ms); void v.play().catch(() => undefined) }
  const pip = async () => {
    const v = video.current
    if (!v) return
    try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await v.requestPictureInPicture() }
    catch (e) { toast(`Picture-in-picture is not available here (${errText(e)}).`, 'info') }
  }
  const notes = (r.notes ?? []).slice().sort((a, b) => a.t - b.t)
  const addNote = (text: string, emoji?: string) => {
    const t = Math.round((video.current?.currentTime ?? pos / 1000) * 1000)
    const n: Note = { id: newId(), t: Math.max(0, Math.min(r.durationMs || t, t)), text: text.trim().slice(0, 500), emoji, at: new Date().toISOString() }
    if (!n.text && !n.emoji) return
    void appendNote(r.id, n)
    setNoteText('')
  }
  const makeGif = async () => {
    if (!blob) return
    video.current?.pause()
    const job = (gifJob.current = exportGif(blob, pos, gif.len * 1000, (p) => setGif((g) => ({ ...g, p }))))
    setGif((g) => ({ ...g, p: 0, job }))
    try {
      const out = await job.promise
      downloadBlob(out, `${safeFileName(r.title)} - ${fmtDuration(pos).replace(/:/g, '.')}.gif`)
      audit('downloaded', r.title, `GIF clip, ${gif.len} s from ${fmtDuration(pos)}, ${fmtSize(out.size)}`)
      toast(`GIF saved (${fmtSize(out.size)})`, 'ok')
    } catch (e) { if (errText(e) !== 'cancelled') toast(`The GIF could not be created: ${errText(e)}`, 'err') }
    finally { gifJob.current = null; setGif((g) => ({ ...g, job: null, p: 0 })) }
  }
  const parent = r.replyTo ? lib.items.find((x) => x.id === r.replyTo) : undefined
  const replies = lib.items.filter((x) => x.replyTo === r.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const reply = () => { video.current?.pause(); contextStore.set((c) => ({ ...c, replyTo: r.id })); close(); go('record'); toast(`Recording a reply to "${r.title}"`, 'info') }
  const marks = r.bookmarks ?? []
  const lines = r.transcript ?? []
  const needle = tq.trim().toLowerCase()
  const shownLines = needle ? lines.filter((l) => l.text.toLowerCase().includes(needle)) : lines
  const current = lines.reduce((best, l, i) => (l.t <= pos + 250 ? i : best), -1)
  const canPip = typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && document.pictureInPictureEnabled

  return (
    <Modal wide title={<span className="row gap6"><button className={`icon-btn star${r.favorite ? ' on' : ''}`} aria-pressed={!!r.favorite} aria-label={r.favorite ? 'Remove from favourites' : 'Add to favourites'} title="Favourite" onClick={() => void toggleFavorite(r.id)}><Icon name={r.favorite ? 'starFill' : 'star'} /></button>{r.title}</span>} onClose={close}>
      <div className="player-layout">
        <div className="player-col">
          <div className="player-frame" ref={frame}>
            {blob && !playErr ? <BlobPlayer blob={blob} autoPlay videoRef={video} onTime={(t) => setPos(t * 1000)} onFail={setPlayErr} /> : loadErr || playErr
              ? (
                <div className="player-msg" role="alert" data-testid="player-error">
                  <Icon name="alert" size={26} />
                  <p><b>{playErr ? 'This browser view could not play the video here.' : 'The video could not be loaded here.'}</b></p>
                  <p className="player-why">{playErr ? `The file is fine in SharePoint (${fmtSize(blob?.size ?? r.size)}). Reason: ${playErr}.` : loadErr}</p>
                  <div className="row gap6 center wrap">
                    {spLink && <button className="btn primary" data-testid="watch-in-sp" data-url={spLink} onClick={() => window.open(spLink, '_blank', 'noopener')}><Icon name="external" size={15} />Watch in SharePoint</button>}
                    <button className="btn" data-testid="player-retry" onClick={() => setAttempt((n) => n + 1)}><Icon name="refresh" size={15} />Try again</button>
                    {blob && <button className="btn" onClick={() => void download()}><Icon name="download" size={15} />Download</button>}
                  </div>
                  <p className="player-why">Details are in Diagnostics (operation log, lines starting with "playback:").</p>
                </div>
              )
              : <div className="player-msg" data-testid="player-loading"><div className="spinner" /><p>{step || (r.hasLocal ? 'Loading…' : 'Loading video from SharePoint…')}</p></div>}
          </div>
          {blob && (
            <div className="player-bar">
              {(marks.length > 0 || notes.length > 0) && (
                <div className="chapters" aria-label="Bookmarks and notes">
                  <div className="chapters-pos" style={{ width: `${Math.min(100, (pos / Math.max(1, r.durationMs)) * 100)}%` }} />
                  {marks.map((b, i) => <button key={`${b.t}-${i}`} className="chapter-dot" style={{ left: `${Math.min(100, (b.t / Math.max(1, r.durationMs)) * 100)}%` }} title={`${fmtDuration(b.t)} ${b.label || `Bookmark ${i + 1}`}`} aria-label={`Jump to ${b.label || `bookmark ${i + 1}`} at ${fmtDuration(b.t)}`} onClick={() => seekTo(b.t)} />)}
                  {notes.map((n) => <button key={n.id} className="chapter-dot note" style={{ left: `${Math.min(100, (n.t / Math.max(1, r.durationMs)) * 100)}%` }} title={`${fmtDuration(n.t)} ${n.emoji ?? ''} ${n.text}`.trim()} aria-label={`Jump to the note at ${fmtDuration(n.t)}`} onClick={() => { seekTo(n.t); setTab('notes') }}>{n.emoji ? <span aria-hidden="true">{n.emoji}</span> : null}</button>)}
                </div>
              )}
              <div className="row gap6 wrap">
                <label className="speed"><span className="sr-only">Playback speed</span>
                  <select className="input select sm" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed">{SPEEDS.map((x) => <option key={x} value={x}>{x}×</option>)}</select>
                </label>
                {canPip && <button className="btn sm" onClick={() => void pip()}><Icon name="pip" size={15} />Picture-in-picture</button>}
                <button className={`btn sm${gif.open ? ' active' : ''}`} onClick={() => setGif((g) => ({ ...g, open: !g.open }))} aria-expanded={gif.open} title="Save a short part as an animated GIF"><Icon name="gif" size={15} />Export GIF</button>
                <span className="grow" />
                {!isMobile && <span className="hint keys"><kbd>Space</kbd><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd><kbd>←</kbd><kbd>→</kbd><kbd>F</kbd></span>}
              </div>
              {gif.open && (
                <div className="gif-box">
                  <span className="label" id="gif-l">GIF clip from <b className="num">{fmtDuration(pos)}</b></span>
                  <div className="seg three" role="radiogroup" aria-labelledby="gif-l">{[5, 10, 15].map((n) => <button key={n} type="button" role="radio" aria-checked={gif.len === n} className={gif.len === n ? 'on' : ''} disabled={!!gif.job} onClick={() => setGif((g) => ({ ...g, len: n }))}><b>{n} s</b></button>)}</div>
                  {gif.job
                    ? <><div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(gif.p * 100)}><i style={{ width: `${gif.p * 100}%` }} /></div><button className="btn sm" onClick={() => gif.job?.cancel()}>Cancel</button></>
                    : <button className="btn sm primary" onClick={() => void makeGif()}><Icon name="download" size={14} />Create GIF</button>}
                  <span className="hint">Move the player to where the clip should start. 480 px wide, no sound - handy for chat and email.</span>
                </div>
              )}
              {marks.length > 0 && <div className="chapter-list">{marks.map((b, i) => <button key={`${b.t}-${i}`} className="chip click" onClick={() => seekTo(b.t)}><Icon name="bookmark" size={12} /><span className="num">{fmtDuration(b.t)}</span>{b.label || `Bookmark ${i + 1}`}</button>)}</div>}
            </div>
          )}
          <div className="player-meta">
            <StatusBadge r={r} />
            <span className={`badge integrity ${integrity.state}`} data-testid="integrity" data-state={integrity.state} title={integrity.state === 'verified' ? `The SHA-256 of this file matches the record: ${r.sha256}` : integrity.state === 'mismatch' ? `The file is ${integrity.actual}, the record says ${r.sha256}` : 'SHA-256 check'}>
              <Icon name={integrity.state === 'mismatch' ? 'alert' : 'shield'} size={13} />{integrity.state === 'verified' ? 'Verified \u2713' : integrity.state === 'mismatch' ? 'Integrity mismatch' : integrity.state === 'checking' ? 'Checking…' : 'Not sealed'}</span>
            <SharedBadge r={r} />
            <LabelBadge r={r} />
            <span><Icon name="clock" size={14} />{fmtDuration(r.durationMs)}</span>
            <span>{fmtSize(r.size)}</span>
            {r.width > 0 && <span>{r.width}×{r.height}</span>}
            <span>{fmtDate(r.createdAt)}</span>
            {r.collection && <span><Icon name="folder" size={14} />{r.collection}</span>}
          </div>
          {integrity.state === 'mismatch' && <p className="note err" role="alert"><Icon name="alert" size={15} />Integrity mismatch: the file that was loaded is not the file that was sealed when this recording was saved. Tell your records administrator. Expected SHA-256 {shortHash(r.sha256)}, found {shortHash(integrity.actual)}.</p>}
          {r.note && <p className={`note${r.status === 'failed' ? ' err' : ''}`}><Icon name={r.status === 'failed' ? 'alert' : 'info'} size={15} />{r.note}</p>}
          <div className="player-actions">
            <button className="btn" onClick={download} disabled={!!busy}><Icon name="download" />{busy === 'download' ? 'Preparing…' : 'Download'}</button>
            <OpenInSharePoint r={r} variant="button" />
            <button className="btn" onClick={() => { video.current?.pause(); openShare(r.id) }}><Icon name="share" />Share</button>
            <button className="btn" onClick={reply} title="Record a video that answers this one"><Icon name="reply" />Record a reply</button>
            <button className="btn" onClick={() => { video.current?.pause(); openCertificate(r.id) }} data-testid="open-cert"><Icon name="cert" />Certificate</button>
            {cloudAvailable && r.hasLocal && (r.status === 'failed' || r.status === 'local') && (
              <button className="btn" onClick={() => void uploadRecording(r.id)}><Icon name={r.status === 'failed' ? 'retry' : 'cloudUp'} />{r.status === 'failed' ? 'Try saving again' : 'Save to SharePoint'}</button>
            )}
          </div>
          {(parent || replies.length > 0 || r.replyTo) && (
            <div className="thread" data-testid="thread">
              <span className="label"><Icon name="reply" size={13} /> Reply thread</span>
              {r.replyTo && (parent
                ? <button className="thread-row parent" onClick={() => openRecording(parent.id)}><Thumb r={parent} /><span><small>In reply to</small><b>{parent.title}</b></span></button>
                : <p className="hint">In reply to a recording that is no longer in your library.</p>)}
              {replies.map((x) => <button key={x.id} className="thread-row" onClick={() => openRecording(x.id)}><Thumb r={x} /><span><small>Reply · {fmtDate(x.createdAt)}</small><b>{x.title}</b></span></button>)}
            </div>
          )}
        </div>
        <div className="player-side">
          <div className={`seg ${lines.length > 0 ? 'three' : 'two'}`} role="tablist" aria-label="Side panel">
            <button role="tab" aria-selected={tab === 'details'} className={tab === 'details' ? 'on' : ''} onClick={() => setTab('details')}>Details</button>
            <button role="tab" aria-selected={tab === 'notes'} className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}>Notes{notes.length ? ` (${notes.length})` : ''}</button>
            {lines.length > 0 && <button role="tab" aria-selected={tab === 'transcript'} className={tab === 'transcript' ? 'on' : ''} onClick={() => setTab('transcript')}>Transcript</button>}
          </div>
          {tab === 'notes' ? (
            <div className="notes-panel">
              <div className="note-add">
                <label htmlFor="note-text" className="label">Note at <b className="num">{fmtDuration(pos)}</b></label>
                <textarea id="note-text" className="input area" rows={2} maxLength={500} value={noteText} placeholder="What should you remember about this moment?" onChange={(e) => setNoteText(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); addNote(noteText) } }} />
                <div className="row gap6 wrap">
                  <span className="reactions" role="group" aria-label="Quick reactions">{REACTIONS.map((x) => <button key={x} className="react-btn" onClick={() => addNote(noteText, x)} aria-label={`Add reaction ${x} at ${fmtDuration(pos)}`} title="Add as a reaction at this moment">{x}</button>)}</span>
                  <span className="grow" />
                  <button className="btn sm primary" disabled={!noteText.trim()} onClick={() => addNote(noteText)}><Icon name="plus" size={14} />Add note</button>
                </div>
                <div><span className="hint">Notes are permanent once added.</span>
                </div>
              </div>
              {notes.length === 0 ? <p className="hint">Notes and reactions are pinned to a moment of the video. Each note is added next to the record as a new entry - notes cannot be changed or removed later.</p> : (
                <ul className="notes">
                  {notes.map((n) => (
                    <li key={n.id}>
                      <button className="note-go" onClick={() => seekTo(n.t)} aria-label={`Jump to ${fmtDuration(n.t)}`}><span className="num">{fmtDuration(n.t)}</span></button>
                      <span className="note-body">{n.emoji && <span className="note-emoji" aria-hidden="true">{n.emoji}</span>}{n.text || <span className="hint">Reaction</span>}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : tab === 'transcript' && lines.length > 0 ? (
            <div className="transcript-panel">
              <div className="search"><Icon name="search" /><input type="search" value={tq} onChange={(e) => setTq(e.target.value)} placeholder="Search the transcript…" aria-label="Search the transcript" /></div>
              <ul className="transcript">
                {shownLines.map((l) => { const i = lines.indexOf(l); return (
                  <li key={`${l.t}-${i}`}><button className={i === current ? 'on' : ''} onClick={() => seekTo(l.t)} aria-current={i === current}><span className="num">{fmtDuration(l.t)}</span><span>{l.text}</span></button></li>
                ) })}
                {!shownLines.length && <li className="hint">No line matches.</li>}
              </ul>
            </div>
          ) : (
            <>
              <div className="record-facts" data-testid="record-facts">
                <p className="permanent"><Icon name="lock" size={15} /><span>Permanent record - it can't be changed or deleted from the app.</span></p>
                <dl className="facts">
                  <div><dt>Title</dt><dd>{r.title}</dd></div>
                  {r.description && <div><dt>Description</dt><dd>{r.description}</dd></div>}
                  <div><dt>Category</dt><dd>{r.category}</dd></div>
                  {r.mode && <div><dt>Mode</dt><dd>{r.mode === 'social' ? 'Social media' : 'Testimonial'}</dd></div>}
                  {r.tags.length > 0 && <div><dt>Tags</dt><dd><span className="tags">{r.tags.map((t) => <span key={t} className="chip mini">{t}</span>)}</span></dd></div>}
                  {r.collection && <div><dt>Collection</dt><dd>{r.collection}</dd></div>}
                  <div><dt>Recorded by</dt><dd>{r.owner.name || r.ownerUpn}</dd></div>
                  <div><dt>Recorded</dt><dd>{new Date(r.createdAt).toLocaleString()}</dd></div>
                  {r.sealedAt && <div><dt>Saved</dt><dd>{new Date(r.sealedAt).toLocaleString()}</dd></div>}
                  {r.requestedBy && <div><dt>Requested by</dt><dd>{r.requestedBy}</dd></div>}
                  {r.meeting && <div><dt>Meeting</dt><dd>{r.meeting}</dd></div>}
                  {r.cloud && <div><dt>Location</dt><dd className="mono small">{r.cloud.path}</dd></div>}
                  {r.cloud?.label && <div><dt>Retention label</dt><dd>{r.cloud.label} {r.cloud.labelState === 'applied' ? '(applied)' : '(not applied)'}</dd></div>}
                  <div><dt>SHA-256</dt><dd className="mono small" title={r.sha256}>{r.sha256 || 'not sealed'}</dd></div>
                </dl>
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
