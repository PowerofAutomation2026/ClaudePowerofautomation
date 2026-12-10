import { useEffect, useMemo, useRef, useState } from 'react'
import type { Note, Recording } from '../types'
import { audit } from '../lib/audit'
import { copyText, downloadBlob, fmtDate, fmtDuration, fmtSize, newId, safeFileName } from '../lib/format'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { fullName } from '../lib/brand'
import { confirmAsk, openRecording } from '../lib/ui'
import { makeQr, qrPng, qrSvg } from '../lib/qr'
import { exportGif, type GifJob } from '../services/gif'
import { cloudAvailable, mailAvailable, sendMail } from '../services/cloud'
import { isMobile } from '../services/recorder'
import { getRecordingBlob, getShareLink, libraryStore, removeRecording, updateRecording, uploadRecording } from '../services/library'
import { Icon } from './Icon'
import { BlobPlayer, Modal, StatusBadge } from './common'
import { MetaForm, type MetaValues } from './MetaForm'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const errText = (e: unknown) => String((e as Error)?.message ?? e)
const metaOf = (r: Recording): MetaValues => ({ title: r.title, description: r.description, tags: r.tags, category: r.category, sharing: r.sharing, collection: r.collection ?? '' })
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2]
const REACTIONS = ['👍', '⭐', '❓', '💡', '✅']

function SharePanel({ r }: { r: Recording }) {
  const [busy, setBusy] = useState('')
  const [to, setTo] = useState('')
  const [qrUrl, setQrUrl] = useState('')
  const qr = useMemo(() => (qrUrl ? makeQr(qrUrl) : null), [qrUrl])
  const canLink = !!r.cloud?.fileId && cloudAvailable
  const withLink = async (what: string, run: (url: string) => Promise<void> | void) => {
    setBusy(what)
    try { await run(await getShareLink(r.id)) }
    catch (e) { toast(errText(e), 'err') }
    finally { setBusy('') }
  }
  const copy = () => withLink('copy', async (url) => { toast((await copyText(url)) ? 'Organization link copied to the clipboard' : `Copy was blocked - here is the link: ${url}`, 'ok') })
  const teamsHref = (url: string) => `https://teams.microsoft.com/share?href=${encodeURIComponent(url)}&msgText=${encodeURIComponent(r.title)}`
  const teams = () => withLink('teams', (url) => {
    if (isMobile) return   // the link below becomes a normal <a>: pop-ups after an async call are blocked on phones
    window.open(teamsHref(url), '_blank', 'noopener,width=720,height=640')
    audit('shared', r.title, 'Share to Teams dialog opened')
  })
  const showQr = () => (qrUrl ? setQrUrl('') : void withLink('qr', (url) => { setQrUrl(url); audit('shared', r.title, 'QR code shown') }))
  const saveQr = async () => { if (!qr) return; const png = await qrPng(qr); if (png) downloadBlob(png, `${safeFileName(r.title)} - QR code.png`); else toast('The QR image could not be created.', 'err') }
  const mobileTeamsUrl = isMobile && r.cloud?.shareUrl ? teamsHref(r.cloud.shareUrl) : ''
  const email = () => withLink('mail', async (url) => {
    const subject = `Recording: ${r.title}`
    const list = to.trim()
    if (mailAvailable && list) {
      if (!/^[^\s@;,]+@[^\s@;,]+(\s*[;,]\s*[^\s@;,]+@[^\s@;,]+)*$/.test(list)) { toast('Enter one or more email addresses, separated by ";".', 'info'); return }
      await sendMail(list, subject, `<p>I shared a recording with you: <b>${esc(r.title)}</b> (${fmtDuration(r.durationMs)}).</p>${r.description ? `<p>${esc(r.description)}</p>` : ''}<p><a href="${esc(url)}">Open the recording</a></p><p style="color:#6b7280;font-size:12px">Shared with ${esc(fullName())}</p>`)
      audit('shared', r.title, `emailed to ${list}`)
      toast(`Link emailed to ${list}`, 'ok')
      setTo('')
    } else {
      window.location.href = `mailto:${list.replace(/[^\w.@;,+-]/g, '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${r.title}\n${url}\n\nShared with ${fullName()}`)}`
      audit('shared', r.title, 'email draft opened')
    }
  })
  return (
    <div className="share-panel">
      {!canLink && (
        <p className="note"><Icon name="info" size={15} />{cloudAvailable ? 'Links work once the recording is saved to OneDrive.' : 'Local mode: there is no cloud copy to link to. Use Download and share the file.'}</p>
      )}
      <div className="share-actions">
        <button className="btn" disabled={!canLink || !!busy} onClick={copy}><Icon name="link" />{busy === 'copy' ? 'Creating link…' : 'Copy organization link'}</button>
        {mobileTeamsUrl
          ? <a className="btn" href={mobileTeamsUrl} target="_blank" rel="noopener noreferrer" onClick={() => audit('shared', r.title, 'Share to Teams link opened')}><Icon name="teams" />Share to Teams</a>
          : <button className="btn" disabled={!canLink || !!busy} onClick={teams}><Icon name="teams" />{isMobile ? (busy === 'teams' ? 'Creating link…' : 'Get Teams link') : 'Share to Teams'}</button>}
        <button className={`btn${qrUrl ? ' active' : ''}`} disabled={!canLink || !!busy} onClick={showQr} aria-expanded={!!qrUrl}><Icon name="qr" />{busy === 'qr' ? 'Creating link…' : 'QR code'}</button>
      </div>
      {qrUrl && (
        <div className="qr-box">
          {qr ? <div className="qr-img" role="img" aria-label="QR code of the organization link" dangerouslySetInnerHTML={{ __html: qrSvg(qr, 200) }} /> : <p className="note err"><Icon name="alert" size={15} />This link is too long for a QR code - copy the link instead.</p>}
          <div className="qr-side">
            <b>Scan to open</b>
            <p className="hint">Point a phone camera at the code. It contains the organization link, so people still sign in with their work account. The code is drawn on this device - the link is not sent to any QR service.</p>
            {qr && <button className="btn sm" onClick={() => void saveQr()}><Icon name="download" size={14} />Save as PNG</button>}
          </div>
        </div>
      )}
      <div className="share-mail">
        <label htmlFor="share-to" className="sr-only">Email recipients</label>
        <input id="share-to" className="input" type="text" inputMode="email" placeholder="name@company.com; …" value={to} disabled={!canLink} onChange={(e) => setTo(e.target.value)} />
        <button className="btn" disabled={!canLink || !!busy} onClick={email}><Icon name="mail" />{busy === 'mail' ? 'Sending…' : mailAvailable && to.trim() ? 'Send email' : 'Email link'}</button>
      </div>
      <p className="hint">{mailAvailable ? 'Sent from your own mailbox through the Office 365 Outlook connector. Leave the address empty to open a draft instead.' : 'Opens a draft in your mail app (the Outlook connector is not added).'}</p>
    </div>
  )
}

export function PlayerModal({ id }: { id: string }) {
  const lib = useStore(libraryStore)
  const r = lib.items.find((x) => x.id === id)
  const [blob, setBlob] = useState<Blob | null>(null)
  const [loadErr, setLoadErr] = useState('')
  const [draft, setDraft] = useState<MetaValues | null>(r ? metaOf(r) : null)
  const [saving, setSaving] = useState(false)
  const [share, setShare] = useState(false)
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
    setBlob(null); setLoadErr('')
    getRecordingBlob(id).then((b) => { if (live) setBlob(b) }, (e) => { if (live) setLoadErr(errText(e)) })
    return () => { live = false }
  }, [id])
  useEffect(() => { if (!r) openRecording(null) }, [r])
  useEffect(() => { if (video.current) video.current.playbackRate = speed }, [speed, blob])

  // Player keys: space / K play-pause, J / L and arrows seek, F fullscreen, < > speed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const v = video.current
      const t = e.target as HTMLElement | null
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
  if (!r || !draft) return null

  const dirty = JSON.stringify(draft) !== JSON.stringify(metaOf(r))
  const close = () => openRecording(null)
  const save = async () => {
    setSaving(true)
    try { await updateRecording(r.id, { ...draft, title: draft.title.trim() || r.title, collection: draft.collection.trim() || undefined }); toast('Details saved', 'ok') }
    finally { setSaving(false) }
  }
  const download = async () => {
    setBusy('download')
    try {
      const b = blob ?? (await getRecordingBlob(r.id))
      downloadBlob(b, `${safeFileName(r.title)}.${r.ext}`)
      audit('downloaded', r.title, fmtSize(b.size))
    } catch (e) { toast(errText(e), 'err') } finally { setBusy('') }
  }
  const del = async () => {
    const ok = await confirmAsk({ title: 'Delete this recording?', message: `"${r.title}" will be removed${r.cloud ? ' from OneDrive and from this device' : ' from this device'}. This cannot be undone.`, confirmLabel: 'Delete', danger: true })
    if (!ok) return
    setBusy('delete')
    try { await removeRecording(r.id); toast('Recording deleted', 'ok'); close() }
    catch (e) { toast(`Could not delete: ${errText(e)}`, 'err') } finally { setBusy('') }
  }
  const seekTo = (ms: number) => { const v = video.current; if (!v) return; v.currentTime = ms / 1000; setPos(ms); void v.play().catch(() => undefined) }
  const pip = async () => {
    const v = video.current
    if (!v) return
    try { if (document.pictureInPictureElement) await document.exitPictureInPicture(); else await v.requestPictureInPicture() }
    catch (e) { toast(`Picture-in-picture is not available here (${errText(e)}).`, 'info') }
  }
  const setThumb = async () => {
    const v = video.current
    if (!v || !v.videoWidth) return
    try {
      const c = document.createElement('canvas')
      c.width = 320; c.height = Math.max(1, Math.round((320 * v.videoHeight) / v.videoWidth))
      c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
      await updateRecording(r.id, { thumb: c.toDataURL('image/jpeg', 0.72) }, true)
      toast('Thumbnail updated from the current frame', 'ok')
    } catch (e) { toast(`Could not set the thumbnail: ${errText(e)}`, 'err') }
  }
  const notes = (r.notes ?? []).slice().sort((a, b) => a.t - b.t)
  const addNote = (text: string, emoji?: string) => {
    const t = Math.round((video.current?.currentTime ?? pos / 1000) * 1000)
    const n: Note = { id: newId(), t: Math.max(0, Math.min(r.durationMs || t, t)), text: text.trim().slice(0, 500), emoji, at: new Date().toISOString() }
    if (!n.text && !n.emoji) return
    void updateRecording(r.id, { notes: [...(r.notes ?? []), n] }, true)
    setNoteText('')
  }
  const removeNote = (nid: string) => void updateRecording(r.id, { notes: (r.notes ?? []).filter((n) => n.id !== nid) }, true)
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
  const marks = r.bookmarks ?? []
  const lines = r.transcript ?? []
  const needle = tq.trim().toLowerCase()
  const shownLines = needle ? lines.filter((l) => l.text.toLowerCase().includes(needle)) : lines
  const current = lines.reduce((best, l, i) => (l.t <= pos + 250 ? i : best), -1)
  const canPip = typeof document !== 'undefined' && 'pictureInPictureEnabled' in document && document.pictureInPictureEnabled

  return (
    <Modal wide title={<span className="row gap6"><button className={`icon-btn star${r.favorite ? ' on' : ''}`} aria-pressed={!!r.favorite} aria-label={r.favorite ? 'Remove from favourites' : 'Add to favourites'} title="Favourite" onClick={() => void updateRecording(r.id, { favorite: !r.favorite }, true)}><Icon name={r.favorite ? 'starFill' : 'star'} /></button>{r.title}</span>} onClose={close}>
      <div className="player-layout">
        <div className="player-col">
          <div className="player-frame" ref={frame}>
            {blob ? <BlobPlayer blob={blob} videoRef={video} onTime={(t) => setPos(t * 1000)} /> : loadErr
              ? <div className="player-msg"><Icon name="alert" size={26} /><p>{loadErr}</p></div>
              : <div className="player-msg"><div className="spinner" /><p>{r.hasLocal ? 'Loading…' : 'Downloading from OneDrive…'}</p></div>}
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
                <button className="btn sm" onClick={() => void setThumb()} title="Use the frame shown now as the thumbnail"><Icon name="image" size={15} />Set thumbnail</button>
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
            <span><Icon name="clock" size={14} />{fmtDuration(r.durationMs)}</span>
            <span>{fmtSize(r.size)}</span>
            {r.width > 0 && <span>{r.width}×{r.height}</span>}
            <span>{fmtDate(r.createdAt)}</span>
            {r.collection && <span><Icon name="folder" size={14} />{r.collection}</span>}
          </div>
          {r.note && <p className={`note${r.status === 'failed' ? ' err' : ''}`}><Icon name={r.status === 'failed' ? 'alert' : 'info'} size={15} />{r.note}</p>}
          <div className="player-actions">
            <button className="btn" onClick={download} disabled={!!busy}><Icon name="download" />{busy === 'download' ? 'Preparing…' : 'Download'}</button>
            <button className={`btn${share ? ' active' : ''}`} onClick={() => setShare((v) => !v)} aria-expanded={share}><Icon name="share" />Share</button>
            {cloudAvailable && r.hasLocal && (r.status === 'failed' || r.status === 'local') && (
              <button className="btn" onClick={() => void uploadRecording(r.id)}><Icon name={r.status === 'failed' ? 'retry' : 'cloudUp'} />{r.status === 'failed' ? 'Retry upload' : 'Upload to OneDrive'}</button>
            )}
            <span className="grow" />
            <button className="btn danger-ghost" onClick={del} disabled={!!busy}><Icon name="trash" />{busy === 'delete' ? 'Deleting…' : 'Delete'}</button>
          </div>
          {share && <SharePanel r={r} />}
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
              </div>
              {notes.length === 0 ? <p className="hint">Notes and reactions are pinned to a moment of the video, shown as markers under the player, and saved with the recording in your OneDrive. Only you see them.</p> : (
                <ul className="notes">
                  {notes.map((n) => (
                    <li key={n.id}>
                      <button className="note-go" onClick={() => seekTo(n.t)} aria-label={`Jump to ${fmtDuration(n.t)}`}><span className="num">{fmtDuration(n.t)}</span></button>
                      <span className="note-body">{n.emoji && <span className="note-emoji" aria-hidden="true">{n.emoji}</span>}{n.text || <span className="hint">Reaction</span>}</span>
                      <button className="icon-btn sm" aria-label="Delete this note" onClick={() => removeNote(n.id)}><Icon name="x" size={13} /></button>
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
              <MetaForm idPrefix="pm" value={draft} onChange={setDraft} />
              <div className="row end">
                <button className="btn" disabled={!dirty || saving} onClick={() => setDraft(metaOf(r))}>Reset</button>
                <button className="btn primary" disabled={!dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  )
}
