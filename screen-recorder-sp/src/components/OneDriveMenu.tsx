import { useEffect, useRef, useState } from 'react'
import type { Recording } from '../types'
import { cloudAvailable } from '../services/cloud'
import { openFileInOneDrive, openFolderInOneDrive } from '../services/onedrive'
import { toast } from '../lib/toast'
import { Icon } from './Icon'

/**
 * "Open in OneDrive" with its two choices. `recs` = one recording (cards, player) or the current selection (bulk bar).
 * The URLs are known synchronously, so window.open runs inside the click and is not treated as a pop-up.
 */
export function OneDriveMenu({ recs, variant = 'icon', label }: { recs: Recording[]; variant?: 'icon' | 'button' | 'small'; label?: string }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); box.current?.querySelector('button')?.focus() } }
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc, true) }
  }, [open])
  if (!cloudAvailable) return null
  const inCloud = recs.filter((r) => r.cloud)
  const name = recs.length === 1 ? recs[0].title : `${recs.length} recordings`
  const openFiles = () => {
    setOpen(false)
    const list = inCloud.slice(0, 5)
    list.forEach((r) => openFileInOneDrive(r))
    if (inCloud.length > 5) toast(`Opened the first 5 of ${inCloud.length} files. Use "Open folder location" to see them all.`, 'info')
    else if (list.length > 1) toast(`${list.length} tabs opened. If only one appeared, allow pop-ups for this page.`, 'info')
  }
  const openFolder = () => { setOpen(false); openFolderInOneDrive(inCloud[0]) }
  const text = label ?? 'Open in OneDrive'
  return (
    <span className="od-menu" ref={box} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation() }}>
      <button type="button" className={variant === 'icon' ? 'icon-btn sm act' : variant === 'small' ? 'btn sm' : 'btn'} aria-haspopup="menu" aria-expanded={open} disabled={!inCloud.length}
        aria-label={`Open ${name} in OneDrive`} title={inCloud.length ? 'Open in OneDrive' : 'Not in OneDrive yet'} onClick={() => setOpen((v) => !v)}>
        <Icon name="onedrive" size={variant === 'button' ? 18 : 15} />{variant !== 'icon' && text}
      </button>
      {open && (
        <span className="od-pop" role="menu" aria-label="Open in OneDrive">
          <button type="button" role="menuitem" autoFocus onClick={openFiles}><Icon name="external" size={15} /><span><b>{inCloud.length > 1 ? `Open ${Math.min(5, inCloud.length)} files in OneDrive` : 'Open file in OneDrive'}</b><small>Plays in the OneDrive web viewer</small></span></button>
          <button type="button" role="menuitem" onClick={openFolder}><Icon name="folderOpen" size={15} /><span><b>Open folder location</b><small>The OneDrive folder that holds {inCloud.length > 1 ? 'the files' : 'the file'}</small></span></button>
        </span>
      )}
    </span>
  )
}
