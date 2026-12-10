import { useMemo, useState } from 'react'
import type { LinkScope, LinkType, Recording } from '../types'
import { audit } from '../lib/audit'
import { fullName } from '../lib/brand'
import { copyText, downloadBlob, fmtDuration, safeFileName } from '../lib/format'
import { embedCode, embedUrl, teamsShareUrl } from '../lib/onedriveUrl'
import { makeQr, qrPng, qrSvg } from '../lib/qr'
import { settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { openShare } from '../lib/ui'
import { cloudAvailable, mailAvailable, sendMail } from '../services/cloud'
import { bound } from '../services/connector'
import { getShareLink, libraryStore, markShared, uploadRecording } from '../services/library'
import { oneDriveFileUrl, oneDriveStore, openFileInOneDrive } from '../services/onedrive'
import { Icon } from './Icon'
import { Modal } from './common'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const errText = (e: unknown) => String((e as Error)?.message ?? e)
const scopeLabel = (s: LinkScope) => (s === 'Organization' ? 'People in my organization' : 'Anyone with the link')

/**
 * The share sheet.
 *
 * "Share in OneDrive…": the native OneDrive sharing dialog (people picker, permissions, expiry) cannot be shown
 * inside this app without an Azure app registration, and SharePoint's `sharedialog.aspx` needs the list id and
 * list-item id of the file, which the OneDrive connector does not return. No documented URL parameter opens the
 * Share pane of the OneDrive web viewer directly. So this button opens the file in OneDrive web (URL shape in
 * lib/onedriveUrl.ts) and tells the user to press "Share" there - VERIFIED: nothing beyond the unit-tested URL
 * building; BEST EFFORT: that the viewer URL resolves in every tenant (it falls back to office.com when the
 * OneDrive address is unknown).
 */
export function ShareSheet({ id }: { id: string }) {
  const lib = useStore(libraryStore)
  const od = useStore(oneDriveStore)
  const settings = useStore(settingsStore)
  const r = lib.items.find((x) => x.id === id)
  const [type, setType] = useState<LinkType>(r?.cloud?.shareType ?? 'View')
  const [scope, setScope] = useState<LinkScope>(r?.cloud?.shareScope ?? settings.shareScope)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [to, setTo] = useState((r?.attendees ?? []).join('; '))
  const [showQr, setShowQr] = useState(false)
  const link = r?.cloud?.links?.[`${type}:${scope}`] ?? (r?.cloud?.shareUrl && (r.cloud.shareType ?? 'View') === type && (r.cloud.shareScope ?? settings.shareScope) === scope ? r.cloud.shareUrl : '')
  const qr = useMemo(() => (showQr && link ? makeQr(link) : null), [showQr, link])
  if (!r) return null
  const close = () => openShare(null)
  const inCloud = !!r.cloud?.fileId && cloudAvailable
  const canLink = inCloud && !!bound('shareLink')
  const fail = (what: string, e: unknown) => { const m = `${what}: ${errText(e)}`; setError(m); toast(`${what} - details are shown in the share sheet.`, 'err') }

  /** Runs `use` with the link; creates it first when needed. Errors are shown in the sheet, never swallowed. */
  const withLink = async (what: string, use: (url: string) => Promise<void> | void) => {
    setBusy(what); setError('')
    try { await use(link || (await getShareLink(r.id, type, scope))) }
    catch (e) { fail('The sharing link could not be created', e) }
    finally { setBusy('') }
  }
  const copy = () => withLink('copy', async (url) => { if (await copyText(url)) toast(`${type} link copied - ${scopeLabel(scope).toLowerCase()}`, 'ok'); else setError(`The browser blocked the clipboard. Copy the link by hand: ${url}`) })
  const inOneDrive = () => {
    const known = openFileInOneDrive(r)
    void markShared(r.id, 'opened in OneDrive to share')
    if (known) toast('OneDrive opened in a new tab. Click "Share" at the top there to invite people, set permissions or an expiry date.', 'info', undefined, 12000)
  }
  const teams = () => {
    // Opened inside the click when the link exists already; otherwise the tab is opened first and pointed at Teams once the link is there (pop-up blockers).
    if (link) { window.open(teamsShareUrl(link, r.title), '_blank', 'noopener'); void markShared(r.id, 'Share to Teams opened'); return }
    const tab = window.open('', '_blank')
    void withLink('teams', (url) => {
      const href = teamsShareUrl(url, r.title)
      if (tab && !tab.closed) { try { tab.opener = null } catch { /* ignore */ } tab.location.href = href } else setError(`The browser blocked the Teams window. Open this address yourself: ${href}`)
      void markShared(r.id, 'Share to Teams opened')
    }).then(() => { if (tab && !tab.closed && tab.location.href === 'about:blank') tab.close() }, () => undefined)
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
  const embedSrc = od.base && r.cloud?.uniqueId ? embedUrl(od.base, r.cloud.uniqueId) : ''
  const copyEmbed = async () => {
    if (!embedSrc) return
    if (await copyText(embedCode(embedSrc, r.title))) { toast('Embed code copied. It plays for people who have access to the file.', 'ok'); audit('shared', r.title, 'embed code copied') }
    else setError(`The browser blocked the clipboard. Embed code: ${embedCode(embedSrc, r.title)}`)
  }

  return (
    <Modal title={<span className="row gap6"><Icon name="share" />Share “{r.title}”</span>} onClose={close} labelId="share-title">
      <div className="share-sheet" data-testid="share-sheet">
        {!inCloud ? (
          <div className="note"><Icon name="info" size={15} /><span>{cloudAvailable ? 'This recording is not in OneDrive yet, so there is nothing to link to.' : 'Local mode: there is no cloud copy to link to. Download the file and share it another way.'}
            {cloudAvailable && r.hasLocal && r.status !== 'uploading' && <> <button className="link" onClick={() => void uploadRecording(r.id)}>Upload now</button></>}</span></div>
        ) : (
          <>
            <button className="btn primary xl share-main" data-autofocus onClick={inOneDrive}><Icon name="onedrive" size={20} /><span><b>Share in OneDrive…</b><small>Opens the file in OneDrive - click Share there to invite people</small></span><Icon name="external" size={16} /></button>
            <p className="hint">OneDrive's own dialog has the people picker, permissions and expiry. {oneDriveFileUrl(r) ? 'It opens in a new tab.' : 'The address of your OneDrive is not known yet, so the OneDrive start page opens instead.'}</p>

            <div className="share-sec">
              <span className="label" id="sl-l">Link</span>
              <div className="row gap6 wrap">
                <div className="seg" role="radiogroup" aria-label="Link permission">
                  {(['View', 'Edit'] as LinkType[]).map((t) => <button key={t} type="button" role="radio" aria-checked={type === t} className={type === t ? 'on' : ''} onClick={() => { setType(t); setError('') }}>Can {t.toLowerCase()}</button>)}
                </div>
                <select className="input select sm" aria-label="Who the link works for" value={scope} onChange={(e) => { setScope(e.target.value as LinkScope); setError('') }}>
                  <option value="Organization">People in my organization</option>
                  <option value="Anonymous">Anyone with the link</option>
                </select>
              </div>
              <div className="link-row">
                <input className="input mono" readOnly value={link || ''} placeholder={canLink ? 'No link yet - press Copy link' : 'CreateShareLink is not available in this build'} aria-label="Sharing link" data-testid="share-link" onFocus={(e) => e.currentTarget.select()} />
                <button className="btn" disabled={!canLink || !!busy} onClick={() => void copy()}><Icon name="link" />{busy === 'copy' ? 'Creating…' : 'Copy link'}</button>
              </div>
              <span className="hint">{link ? <><b>{type === 'Edit' ? 'Can edit' : 'Can view'}</b> · {scopeLabel(scope)}. </> : null}Links are created by OneDrive in your name; your organization's sharing policy applies. For specific people, use “Share in OneDrive…”.</span>
            </div>

            <div className="share-grid">
              <button className="btn" disabled={!canLink || !!busy} onClick={teams}><Icon name="teams" />{busy === 'teams' ? 'Creating link…' : 'Share to Teams'}</button>
              <button className={`btn${showQr ? ' active' : ''}`} disabled={!canLink || !!busy} aria-expanded={showQr} onClick={() => { if (showQr) setShowQr(false); else void withLink('qr', () => { setShowQr(true); audit('shared', r.title, 'QR code shown') }) }}><Icon name="qr" />{busy === 'qr' ? 'Creating link…' : 'QR code'}</button>
              <button className="btn" disabled={!embedSrc} title={embedSrc ? 'An <iframe> for SharePoint pages, wikis or intranet sites' : 'Not available: the OneDrive address or the file id is not known for this recording'} onClick={() => void copyEmbed()}><Icon name="code" />Copy embed code</button>
            </div>
            {showQr && link && (
              <div className="qr-box">
                {qr ? <div className="qr-img" role="img" aria-label="QR code of the sharing link" dangerouslySetInnerHTML={{ __html: qrSvg(qr, 180) }} /> : <p className="note err"><Icon name="alert" size={15} />This link is too long for a QR code - copy the link instead.</p>}
                <div className="qr-side"><b>Scan to open</b><p className="hint">Drawn on this device - the link is not sent to any QR service. People still sign in with their work account.</p>
                  {qr && <button className="btn sm" onClick={() => void saveQr()}><Icon name="download" size={14} />Save as PNG</button>}</div>
              </div>
            )}

            <div className="share-sec">
              <label className="label" htmlFor="share-to">E-mail{r.meeting ? ` - attendees of “${r.meeting}”` : ''}</label>
              <div className="link-row">
                <input id="share-to" className="input" type="text" inputMode="email" placeholder="name@company.com; …" value={to} onChange={(e) => setTo(e.target.value)} />
                <button className="btn" disabled={!canLink || !!busy} onClick={() => void email()}><Icon name="mail" />{busy === 'mail' ? 'Sending…' : mailAvailable && to.trim() ? 'Send' : 'Open draft'}</button>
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
  if (!c || !(c.shareUrl || c.sharedAt)) return null
  const scope = c.shareUrl ? ((c.shareScope ?? 'Organization') === 'Organization' ? 'Organization' : 'Anyone') : 'In OneDrive'
  return <span className="badge shared" title={`Shared${c.sharedAt ? ` on ${new Date(c.sharedAt).toLocaleDateString()}` : ''} - ${c.shareUrl ? `${c.shareType === 'Edit' ? 'edit' : 'view'} link for ${scope === 'Organization' ? 'people in your organization' : 'anyone with the link'}` : 'shared from OneDrive'}`}><Icon name="users" size={12} />Shared · {scope}</span>
}
