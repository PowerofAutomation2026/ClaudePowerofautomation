/** "Request a recording": a link (and a code) that opens the recorder for a colleague with the title and tags filled in. */
import { useState } from 'react'
import { CATEGORIES } from '../types'
import { audit } from '../lib/audit'
import { fullName } from '../lib/brand'
import { encodeRequest } from '../lib/dev'
import { copyText } from '../lib/format'
import { lsGet, lsSet } from '../lib/scope'
import { toast } from '../lib/toast'
import { openRequest } from '../lib/ui'
import { displayUser } from '../services/library'
import { inIframe } from '../services/recorder'
import { mailAvailable, sendMail } from '../services/sp'
import { Icon } from './Icon'
import { Modal, TagInput } from './common'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
/** Address of this app: its own URL when it runs in its own window; inside the Power Apps player the user pastes the app link once. */
const ownUrl = () => { try { const u = new URL(window.location.href); u.search = ''; u.hash = ''; return u.href } catch { return '' } }

export function RequestDialog() {
  const [title, setTitle] = useState('')
  const [tags, setTags] = useState<string[]>([])
  const [category, setCategory] = useState('')
  const [note, setNote] = useState('')
  const [to, setTo] = useState('')
  const [app, setApp] = useState(() => (inIframe ? lsGet<string>('appLink', '') : ownUrl()))
  const [busy, setBusy] = useState(false)
  const close = () => openRequest(false)
  const me = displayUser()
  const code = title.trim() ? encodeRequest({ title: title.trim(), tags, from: me.name, note: note.trim() || undefined, category: category || undefined }) : ''
  const base = app.trim().split('#')[0]
  const link = code && /^https?:\/\//i.test(base) ? `${base}${base.includes('?') ? '&' : '?'}request=${code}` : ''
  const remember = () => { if (inIframe && base) lsSet('appLink', base) }
  const copy = async (text: string, what: string) => { remember(); if (await copyText(text)) { toast(`${what} copied`, 'ok'); audit('requested', title.trim(), `${what.toLowerCase()} copied`) } else toast('The browser blocked the clipboard.', 'err') }
  const send = async () => {
    const list = to.trim().replace(/[;,\s]+$/, '')
    const subject = `Please record: ${title.trim()}`
    const how = link ? `Open this link to start: ${link}` : `Open ${fullName()}, go to Record, choose "Paste the request" and paste this code: ${code}`
    remember()
    if (mailAvailable && list) {
      if (!/^[^\s@;,]+@[^\s@;,]+(\s*[;,]\s*[^\s@;,]+@[^\s@;,]+)*$/.test(list)) { toast('Enter one or more e-mail addresses, separated by ";".', 'err'); return }
      setBusy(true)
      try {
        await sendMail(list, subject, `<p>${esc(me.name)} asks you for a screen recording: <b>${esc(title.trim())}</b>.</p>${note.trim() ? `<p>${esc(note.trim())}</p>` : ''}<p>${link ? `<a href="${esc(link)}">Start the recording</a>` : `Open ${esc(fullName())} &gt; Record &gt; "Paste the request" and paste this code:<br><code>${esc(code)}</code>`}</p>`)
        toast(`Request e-mailed to ${list}`, 'ok'); audit('requested', title.trim(), `e-mailed to ${list}`); close()
      } catch (e) { toast(`The e-mail could not be sent: ${String((e as Error)?.message ?? e)}`, 'err') } finally { setBusy(false) }
    } else {
      window.location.href = `mailto:${list.replace(/[^\w.@;,+'-]/g, '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${me.name} asks you for a screen recording: ${title.trim()}\n${note.trim() ? `${note.trim()}\n` : ''}\n${how}`)}`
      audit('requested', title.trim(), 'e-mail draft opened')
    }
  }
  return (
    <Modal title={<span className="row gap6"><Icon name="mail" />Request a recording</span>} onClose={close} labelId="req-title">
      <div className="share-sheet" data-testid="request-dialog">
        <p className="hint">Ask a colleague to record something. They get a link that opens the recorder with the title and tags already filled in - the recording is saved in <b>their</b> folder.</p>
        <div className="field"><label htmlFor="rq-title">What should be recorded?</label><input id="rq-title" className="input" data-autofocus value={title} maxLength={120} placeholder="e.g. How to file an expense report" onChange={(e) => setTitle(e.target.value)} /></div>
        <div className="field"><label htmlFor="rq-tags">Tags</label><TagInput id="rq-tags" value={tags} onChange={setTags} /></div>
        <div className="field-pair">
          <div className="field"><label htmlFor="rq-cat">Category</label><select id="rq-cat" className="input select" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">Their choice</option>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></div>
          <div className="field"><label htmlFor="rq-to">Send to</label><input id="rq-to" className="input" type="text" inputMode="email" placeholder="name@company.com" value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
        <div className="field"><label htmlFor="rq-note">Note (optional)</label><textarea id="rq-note" className="input area" rows={2} maxLength={400} value={note} onChange={(e) => setNote(e.target.value)} /></div>
        {inIframe && <div className="field"><label htmlFor="rq-app">Link of this app</label><input id="rq-app" className="input mono" value={app} placeholder="https://apps.powerapps.com/play/e/…/a/…" onChange={(e) => setApp(e.target.value)} /><span className="hint">Paste the address you open this app with (asked once). Without it the request works as a code.</span></div>}
        <div className="link-row"><input className="input mono" readOnly value={link || code} placeholder="Type a title first" aria-label={link ? 'Request link' : 'Request code'} data-testid="request-link" onFocus={(e) => e.currentTarget.select()} />
          <button className="btn" disabled={!code} onClick={() => void copy(link || code, link ? 'Request link' : 'Request code')} data-testid="request-copy"><Icon name="copy" />{link ? 'Copy link' : 'Copy code'}</button></div>
        <div className="row end gap6"><button className="btn" onClick={close}>Close</button><button className="btn primary" disabled={!code || busy} onClick={() => void send()}><Icon name="mail" />{busy ? 'Sending…' : mailAvailable && to.trim() ? 'Send request' : 'Open e-mail draft'}</button></div>
      </div>
    </Modal>
  )
}
