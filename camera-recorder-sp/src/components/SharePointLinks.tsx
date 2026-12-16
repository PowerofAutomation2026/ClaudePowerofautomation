import type { Recording } from '../types'
import { audit } from '../lib/audit'
import { openFolderInSharePoint, openInSharePoint } from '../lib/spUrl'
import { Icon } from './Icon'

/** "Open in SharePoint" for a saved recording: the library view with the file selected, or its folder. */
export function OpenInSharePoint({ r, variant = 'icon', folder }: { r: Recording; variant?: 'icon' | 'button' | 'small'; folder?: boolean }) {
  if (!r.cloud || r.status !== 'cloud') return null
  const href = folder ? openFolderInSharePoint(r.cloud.site, r.cloud.path) : openInSharePoint(r.cloud.site, r.cloud.path)
  const label = folder ? 'Open folder in SharePoint' : 'Open in SharePoint'
  const done = () => audit('opened', r.title, folder ? 'folder opened in SharePoint' : 'opened in SharePoint')
  if (variant === 'icon') return <a className="icon-btn sm act" href={href} target="_blank" rel="noreferrer" aria-label={`${label}: ${r.title}`} title={label} data-testid="open-sp" onClick={done}><Icon name={folder ? 'folderOpen' : 'site'} size={15} /></a>
  return <a className={`btn${variant === 'small' ? ' sm' : ''}`} href={href} target="_blank" rel="noreferrer" data-testid={folder ? 'open-sp-folder' : 'open-sp'} onClick={done}><Icon name={folder ? 'folderOpen' : 'site'} size={variant === 'small' ? 14 : 18} />{label}</a>
}
/** Retention label asked for at deploy time: shown on the card. */
export function LabelBadge({ r }: { r: Recording }) {
  const c = r.cloud
  if (!c?.label) return null
  return <span className={`badge ${c.labelState === 'applied' ? 'ok' : 'warn'}`} data-testid="label-badge" title={c.labelState === 'applied' ? `Retention label "${c.label}" was applied in SharePoint` : `The retention label "${c.label}" could not be applied: ${c.labelNote ?? ''}`}><Icon name="tag" size={12} />{c.labelState === 'applied' ? c.label : `${c.label} (not applied)`}</span>
}
