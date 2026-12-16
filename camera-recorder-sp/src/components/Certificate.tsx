/** "Record certificate": a printable page (window.print + the print stylesheet) that states what the record is and how to verify it. */
import { useEffect, useState } from 'react'
import { audit } from '../lib/audit'
import { brandStore, fullName, orgName } from '../lib/brand'
import { fmtDuration, fmtSize } from '../lib/format'
import { serverRelative } from '../lib/spUrl'
import { useStore } from '../lib/store'
import { openCertificate } from '../lib/ui'
import { getRecordingBlob, libraryStore, userStore, verifyIntegrity, type Integrity } from '../services/library'
import { BrandLogo } from './Brand'
import { Icon } from './Icon'
import { Modal } from './common'

export function Certificate({ id }: { id: string }) {
  const r = useStore(libraryStore).items.find((x) => x.id === id)
  const user = useStore(userStore)
  const brand = useStore(brandStore).packaged
  const [check, setCheck] = useState<{ state: Integrity | 'checking' | 'unavailable'; at: string }>({ state: 'checking', at: '' })
  const [now] = useState(() => new Date())
  useEffect(() => {
    let live = true
    getRecordingBlob(id).then((b) => verifyIntegrity(id, b)).then((v) => { if (live) setCheck({ state: v.state, at: new Date().toISOString() }) }, () => { if (live) setCheck({ state: 'unavailable', at: '' }) })
    return () => { live = false }
  }, [id])
  useEffect(() => { document.body.classList.add('has-print-area'); return () => document.body.classList.remove('has-print-area') }, [])
  if (!r) return null
  const close = () => openCertificate(null)
  const print = () => { audit('certificate', r.title, `record certificate printed (SHA-256 ${r.sha256.slice(0, 12)}…)`); window.print() }
  const c = r.cloud
  const rows: [string, string][] = [
    ['Title', r.title],
    ['Record ID', r.id],
    ['Owner', `${r.owner.name || r.ownerUpn}${r.ownerUpn ? ` <${r.ownerUpn}>` : ''}`],
    ['Recorded', new Date(r.createdAt).toLocaleString()],
    ['Saved (sealed)', r.sealedAt ? new Date(r.sealedAt).toLocaleString() : 'not sealed'],
    ['Duration', fmtDuration(r.durationMs)],
    ['Size and format', `${fmtSize(r.size)} (${r.size.toLocaleString()} bytes) · ${r.mime}${r.width ? ` · ${r.width}×${r.height}` : ''}`],
    ['Category and tags', [r.category, ...r.tags].join(', ')],
    ...(r.requestedBy ? [['Requested by', r.requestedBy] as [string, string]] : []),
    ...(r.consent ? [['Recording consent', 'confirmed before recording'] as [string, string]] : []),
    ['SharePoint site', c ? c.site : 'not saved to SharePoint (device only)'],
    ['SharePoint path', c ? serverRelative(c.site, c.path) : '-'],
    ['Retention label', c?.label ? `${c.label} - ${c.labelState === 'applied' ? 'applied' : 'requested, NOT applied'}` : 'none requested by the app'],
    ['Upload check', c ? (c.verified === 'sha256' ? 'read back from SharePoint and compared byte for byte (SHA-256)' : 'size compared after upload') : '-'],
  ]
  return (
    <Modal wide title={<span className="row gap6"><Icon name="cert" />Record certificate</span>} onClose={close} labelId="cert-title"
      footer={<><span className="hint grow">Use "Save as PDF" in the print dialog to keep a file.</span><button className="btn" onClick={close}>Close</button><button className="btn primary" data-autofocus onClick={print} data-testid="cert-print"><Icon name="print" />Print / Save as PDF</button></>}>
      <article className="certificate print-area" data-testid="certificate">
        <header className="cert-head">
          <BrandLogo size={46} />
          <div><small>{orgName() || fullName()}</small><h1>Record certificate</h1></div>
          <div className={`cert-seal ${check.state}`} data-testid="cert-seal" data-state={check.state}><Icon name={check.state === 'mismatch' ? 'alert' : 'shield'} size={22} /><span>{check.state === 'verified' ? 'Verified' : check.state === 'mismatch' ? 'Integrity mismatch' : check.state === 'checking' ? 'Checking…' : 'Not checked'}</span></div>
        </header>
        <p className="cert-lead">This certifies that the screen recording below was saved as a permanent, write-once record by <b>{fullName()}</b>. The application has no function to change, replace or delete a saved recording.</p>
        <table className="cert-table"><tbody>{rows.map(([k, v]) => <tr key={k}><th scope="row">{k}</th><td>{v}</td></tr>)}</tbody></table>
        <div className="cert-hash"><span>SHA-256 fingerprint of the video file</span><code data-testid="cert-hash">{r.sha256 || 'not sealed'}</code></div>
        <p className="cert-note">{check.state === 'verified' ? `Integrity check at ${new Date(check.at).toLocaleString()}: the file was read again and its SHA-256 matches the fingerprint above.` : check.state === 'mismatch' ? 'Integrity check FAILED: the file that was read does not match the fingerprint above.' : check.state === 'checking' ? 'Integrity check running…' : 'The file could not be read for an integrity check right now.'} To verify independently, download the file from SharePoint and run <code>certutil -hashfile "&lt;file&gt;" SHA256</code> (Windows) or <code>shasum -a 256 &lt;file&gt;</code>.</p>
        <footer className="cert-foot"><span>Issued {now.toLocaleString()} by {user.name || user.upn || 'the signed-in user'}</span><span>{brand.footerText}</span></footer>
      </article>
    </Modal>
  )
}
