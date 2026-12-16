import { useMemo, useState } from 'react'
import type { LinkScope, Recording } from '../types'
import { audit } from '../lib/audit'
import { fullName } from '../lib/brand'
import { copyText, downloadBlob, fmtDuration, safeFileName } from '../lib/format'
import { makeQr, qrPng, qrSvg } from '../lib/qr'
import { openInSharePoint, teamsShareUrl } from '../lib/spUrl'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { openShare } from '../lib/ui'
import { getShareLink, libraryStore, markShared, uploadRecording } from '../services/library'
import { cloudAvailable, mailAvailable, sendMail } from '../services/sp'
import { Icon } from './Icon'
import { Modal } from './common'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const errText = (e: unknown) => String((e as Error)?.message ?? e)
type Kind = 'direct' | LinkScope
const KINDS: { key: Kind; label: string; hint: string }[] = [
  { key: 'direct', label: 'People who can open the library', hint: 'The plain address of the file. It works for everyone who already has access to the SharePoint library - nothing is changed in SharePoint.' },
  { key: 'Organization', label: 'People in my organization', hint: 'SharePoint creates a view-only sharing link in your name. Your organization\'s sharing policy decides whether this is allowed.' },
  { key: 'Anonymous', label: 'Anyone with the link', hint: 'A view-only link that works without signing in - most organizations switch this off for record libraries.' },
]

/**
 * The share sheet. Sharing never changes the record: links are view-only. The default is the direct address of the
 * file (no call at all). Sharing links are created by SharePoint in the user's name (connector action, then the
 * REST ShareLink call) - when SharePoint refuses, everything that was tried is shown here.
 */
export function ShareSheet({ id }: { id: string }) {
  const lib = useStore(libraryStore)
  const r = lib.items.find((x) => x.id === id)
  const [kind, setKind] = useState<Kind>('direct')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [to, setTo] = useState((r?.attendees ?? []).join('; '))
  const [showQr, setShowQr] = useState(false)
  const link = !r?.cloud ? '' : kind === 'direct' ? r.cloud.webUrl : r.cloud.links?.[`View:${kind}`] ?? ''
  const qr = useMemo(() => (showQr && link ? makeQr(link) : null), [showQr, link])
  if (!r) return null
  const close = () => openShare(null)
  const inCloud = !!r.cloud && r.status === 'cloud'
  const fail = (what: string, e: unknown) => { const m = `${what}: ${errText(e)}`; setError(m); toast(`${what} - details are shown in the share sheet.`, 'err') }

  /** Runs `use` with the link; creates the sharing link first when needed. Errors are shown in the sheet, never swallowed. */
  const withLink = async (what: string, use: (url: string) => Promise<void> | void) => {
    setBusy(what); setError('')
    try { await use(link || (await getShareLink(r.id, 'View', kind as LinkScope))) }
    catch (e) { fail('SharePoint did not create the sharing link', e) }
    finally { setBusy('') }
  }
  const copy = () => withLink('copy', async (url) => {
    if (await copyText(url)) { toast('Link copied', 'ok'); if (kind === 'direct') void markShared(r.id, 'direct link copied') }
    else setError(`The browser blocked the clipboard. Copy the link by hand: ${url}`)
  })
  const teams = () => {
    if (link) { window.open(teamsShareUrl(link, r.title), '_blank', 'noopener'); void markShared(r.id, 'Share to Teams opened'); return }
    const tab = window.open('', '_blank')
    void withLink('teams', (url) => {
      const href = teamsShareUrl(url, r.title)
      if (tab && !tab.closed) { try { tab.opener = null } catch { /* ignore */ } tab.location.href = href } else setError(`The browser blocked the Teams window. Open this address yourself: ${href}`)
      void markShared(r.id, 'Share to Teams opened')
    }).then(() => { try { if (tab && !tab.closed && tab.location.href === 'about:blank') tab.close() } catch { /* navigated away */ } }, () => undefined)
  }
  const email = () => withLink('mail', async (url) => {
    const subject = `Recording: ${r.title}`
    const list = to.trim().replace(/[;,\s]+$/, '')
    if (mailAvailable && list) {
      if (!/^[^\s@;,]+@[^\s@;,]+(\s*[;,]\s*[^\s@;,]+@[^\s@;,]+)*$/.test(list)) { setError('Enter one or more e-mail addresses, separated by ";".'); return }
      try { await sendMail(list, subject, `<p>I shared a recording with you: <b>${esc(r.title)}</b> (${fmtDuration(r.durationMs)}).</p>${r.description ? `<p>${esc(r.description)}</p>` : ''}<p><a href="${esc(url)}">Open the recording</a></p><p style="color:#6b7280;font-size:12px">Shared with ${esc(fullName())}</p>`) }
      catch (e) { fail('The e-mail could not be sent', e); return }
      void markShared(r.id, `emailed to ${list}`)
      toast(`Link e-mailed to ${list}`, 'ok')
    } else {
      window.location.href = `mailto:${list.replace(/[^\w.@;,+'-]/g, '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${r.title}\n${url}\n\nShared with ${fullName()}`)}`
      void markShared(r.id, 'e-mail draft opened')
    }
  })
  const saveQr = async () => { if (!qr) return; const png = await qrPng(qr); if (png) downloadBlob(png, `${safeFileName(r.title)} - QR code.png`); else setError('The QR image could not be created.') }
  const k = KINDS.find((x) => x.key === kind)!

  return (
    <Modal title={<span className="row gap6"><Icon name="share" />Share “{r.title}”</span>} onClose={close} labelId="share-title">
      <div className="share-sheet" data-testid="share-sheet">
        {!inCloud ? (
          <div className="note"><Icon name="info" size={15} /><span>{cloudAvailable ? 'This recording is not in SharePoint yet, so there is nothing to link to.' : 'Local mode: there is no SharePoint copy to link to. Download the file and share it another way.'}
            {cloudAvailable && r.hasLocal && r.status !== 'uploading' && <> <button className="link" onClick={() => void uploadRecording(r.id)}>Save to SharePoint now</button></>}</span></div>
        ) : (
          <>
            <div className="share-sec">
              <label className="label" htmlFor="share-kind">Who should be able to open it?</label>
              <select id="share-kind" className="input select" value={kind} data-testid="share-kind" onChange={(e) => { setKind(e.target.value as Kind); setError(''); setShowQr(false) }}>
                {KINDS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
              </select>
              <div className="link-row">
                <input className="input mono" readOnly value={link} placeholder="No link yet - press Copy link" aria-label="Link" data-testid="share-link" onFocus={(e) => e.currentTarget.select()} />
                <button className="btn primary" data-autofocus disabled={!!busy} onClick={() => void copy()} data-testid="share-copy"><Icon name="link" />{busy === 'copy' ? 'Creating…' : 'Copy link'}</button>
              </div>
              <span className="hint">{k.hint} Links are view-only: sharing never changes the record.</span>
            </div>

            <div className="share-grid">
              <button className="btn" disabled={!!busy} onClick={teams}><Icon name="teams" />{busy === 'teams' ? 'Creating link…' : 'Share to Teams'}</button>
              <button className={`btn${showQr ? ' active' : ''}`} disabled={!!busy} aria-expanded={showQr} onClick={() => { if (showQr) setShowQr(false); else void withLink('qr', () => { setShowQr(true); audit('shared', r.title, 'QR code shown') }) }}><Icon name="qr" />{busy === 'qr' ? 'Creating link…' : 'QR code'}</button>
              <a className="btn" href={openInSharePoint(r.cloud!.site, r.cloud!.path)} target="_blank" rel="noreferrer" onClick={() => void markShared(r.id, 'opened in SharePoint to share')} title="SharePoint's own Share dialog: people picker and permissions"><Icon name="site" />Share in SharePoint…</a>
            </div>
            {showQr && link && (
              <div className="qr-box">
                {qr ? <div className="qr-img" role="img" aria-label="QR code of the link" dangerouslySetInnerHTML={{ __html: qrSvg(qr, 180) }} /> : <p className="note err"><Icon name="alert" size={15} />This link is too long for a QR code - copy the link instead.</p>}
                <div className="qr-side"><b>Scan to open</b><p className="hint">Drawn on this device - the link is not sent to any QR service. People still sign in with their work account.</p>
                  {qr && <button className="btn sm" onClick={() => void saveQr()}><Icon name="download" size={14} />Save as PNG</button>}</div>
              </div>
            )}

            <div className="share-sec">
              <label className="label" htmlFor="share-to">E-mail{r.meeting ? ` - attendees of “${r.meeting}”` : ''}</label>
              <div className="link-row">
                <input id="share-to" className="input" type="text" inputMode="email" placeholder="name@company.com; …" value={to} onChange={(e) => setTo(e.target.value)} />
                <button className="btn" disabled={!!busy} onClick={() => void email()}><Icon name="mail" />{busy === 'mail' ? 'Sending…' : mailAvailable && to.trim() ? 'Send' : 'Open draft'}</button>
              </div>
              <span className="hint">{mailAvailable ? 'Sent from your own mailbox through the Office 365 Outlook connector. Leave the address empty to open a draft instead.' : 'Opens a draft in your mail app (the Outlook connector is not added).'}</span>
            </div>
          </>
        )}
        {error && (
          <div className="note err" role="alert" data-testid="share-error"><Icon name="alert" size={15} /><span className="grow">{error}</span>
            <button className="btn sm" onClick={() => void copyText(error).then((ok) => toast(ok ? 'Error details copied' : 'Copy was blocked', ok ? 'ok' : 'err'))}><Icon name="copy" size={13} />Copy details</button></div>
        )}
      </div>
    </Modal>
  )
}

/** Small "Shared" marker for cards and rows. */
export function SharedBadge({ r }: { r: Recording }) {
  const c = r.cloud
  if (!c?.sharedAt) return null
  const scope = c.links?.['View:Anonymous'] ? 'Anyone' : c.links?.['View:Organization'] ? 'Organization' : 'Link'
  return <span className="badge shared" title={`Shared on ${new Date(c.sharedAt).toLocaleDateString()}`}><Icon name="users" size={12} />Shared · {scope}</span>
}
