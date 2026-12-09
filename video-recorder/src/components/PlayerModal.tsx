import { useEffect, useState } from 'react'
import type { Recording } from '../types'
import { audit } from '../lib/audit'
import { copyText, downloadBlob, fmtDate, fmtDuration, fmtSize, safeFileName } from '../lib/format'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { confirmAsk, openRecording } from '../lib/ui'
import { cloudAvailable, mailAvailable, sendMail } from '../services/cloud'
import { isMobile } from '../services/recorder'
import { getRecordingBlob, getShareLink, libraryStore, removeRecording, updateRecording, uploadRecording } from '../services/library'
import { Icon } from './Icon'
import { BlobPlayer, Modal, StatusBadge } from './common'
import { MetaForm, type MetaValues } from './MetaForm'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const errText = (e: unknown) => String((e as Error)?.message ?? e)
const metaOf = (r: Recording): MetaValues => ({ title: r.title, description: r.description, tags: r.tags, category: r.category, sharing: r.sharing })

function SharePanel({ r }: { r: Recording }) {
  const [busy, setBusy] = useState('')
  const [to, setTo] = useState('')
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
  const mobileTeamsUrl = isMobile && r.cloud?.shareUrl ? teamsHref(r.cloud.shareUrl) : ''
  const email = () => withLink('mail', async (url) => {
    const subject = `Recording: ${r.title}`
    const list = to.trim()
    if (mailAvailable && list) {
      if (!/^[^\s@;,]+@[^\s@;,]+(\s*[;,]\s*[^\s@;,]+@[^\s@;,]+)*$/.test(list)) { toast('Enter one or more email addresses, separated by ";".', 'info'); return }
      await sendMail(list, subject, `<p>I shared a recording with you: <b>${esc(r.title)}</b> (${fmtDuration(r.durationMs)}).</p>${r.description ? `<p>${esc(r.description)}</p>` : ''}<p><a href="${esc(url)}">Open the recording</a></p>`)
      audit('shared', r.title, `emailed to ${list}`)
      toast(`Link emailed to ${list}`, 'ok')
      setTo('')
    } else {
      window.location.href = `mailto:${list.replace(/[^\w.@;,+-]/g, '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${r.title}\n${url}`)}`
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
      </div>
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

  useEffect(() => {
    let live = true
    setBlob(null); setLoadErr('')
    getRecordingBlob(id).then((b) => { if (live) setBlob(b) }, (e) => { if (live) setLoadErr(errText(e)) })
    return () => { live = false }
  }, [id])
  useEffect(() => { if (!r) openRecording(null) }, [r])
  if (!r || !draft) return null

  const dirty = JSON.stringify(draft) !== JSON.stringify(metaOf(r))
  const close = () => openRecording(null)
  const save = async () => {
    setSaving(true)
    try { await updateRecording(r.id, { ...draft, title: draft.title.trim() || r.title }); toast('Details saved', 'ok') }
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

  return (
    <Modal wide title={r.title} onClose={close}>
      <div className="player-layout">
        <div className="player-col">
          <div className="player-frame">
            {blob ? <BlobPlayer blob={blob} /> : loadErr
              ? <div className="player-msg"><Icon name="alert" size={26} /><p>{loadErr}</p></div>
              : <div className="player-msg"><div className="spinner" /><p>{r.hasLocal ? 'Loading…' : 'Downloading from OneDrive…'}</p></div>}
          </div>
          <div className="player-meta">
            <StatusBadge r={r} />
            <span><Icon name="clock" size={14} />{fmtDuration(r.durationMs)}</span>
            <span>{fmtSize(r.size)}</span>
            {r.width > 0 && <span>{r.width}×{r.height}</span>}
            <span>{fmtDate(r.createdAt)}</span>
            {r.owner.name && <span>{r.owner.name}</span>}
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
          <MetaForm idPrefix="pm" value={draft} onChange={setDraft} />
          <div className="row end">
            <button className="btn" disabled={!dirty || saving} onClick={() => setDraft(metaOf(r))}>Reset</button>
            <button className="btn primary" disabled={!dirty || saving} onClick={save}>{saving ? 'Saving…' : 'Save changes'}</button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
