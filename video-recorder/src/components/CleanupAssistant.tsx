import { useMemo, useState } from 'react'
import type { Recording } from '../types'
import { fmtDate, fmtDuration, fmtSize } from '../lib/format'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { confirmAsk, openRecording } from '../lib/ui'
import { dropLocalCopy, libraryStore, removeRecording } from '../services/library'
import { Icon } from './Icon'
import { Thumb } from './common'

type Tab = 'largest' | 'oldest' | 'duplicates'
/** Recordings with the same size and (rounded) duration are almost certainly the same video saved twice. */
export function duplicateGroups(items: Recording[]): Recording[][] {
  const by = new Map<string, Recording[]>()
  for (const r of items) { if (!r.size) continue; const k = `${r.size}|${Math.round(r.durationMs / 1000)}`; by.set(k, [...(by.get(k) ?? []), r]) }
  return [...by.values()].filter((g) => g.length > 1).map((g) => g.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
}

/** Settings > Storage: what takes the most room, what is old, what is there twice - with one-click actions. */
export function CleanupAssistant() {
  const items = useStore(libraryStore).items
  const [tab, setTab] = useState<Tab>('largest')
  const [busy, setBusy] = useState('')
  const dups = useMemo(() => duplicateGroups(items), [items])
  const rows = useMemo(() => {
    if (tab === 'largest') return items.slice().sort((a, b) => b.size - a.size).slice(0, 5)
    if (tab === 'oldest') return items.slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, 5)
    return dups.flatMap((g) => g.slice(1))          // every copy after the first (oldest) one
  }, [items, tab, dups])
  const local = items.filter((r) => r.hasLocal && r.status === 'cloud')
  const del = async (r: Recording) => {
    if (!(await confirmAsk({ title: 'Delete this recording?', message: `"${r.title}" (${fmtSize(r.size)}) will be removed${r.cloud ? ' from OneDrive and from this device' : ' from this device'}. This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return
    setBusy(r.id)
    try { await removeRecording(r.id); toast(`Deleted - ${fmtSize(r.size)} freed`, 'ok') } catch (e) { toast(`Could not delete: ${String((e as Error)?.message ?? e)}`, 'err') } finally { setBusy('') }
  }
  const cloudOnly = async (r: Recording) => { setBusy(r.id); try { toast((await dropLocalCopy(r.id)) ? `Local copy removed - "${r.title}" stays in OneDrive` : 'Nothing to remove', 'ok') } finally { setBusy('') } }
  const allCloudOnly = async () => {
    if (!(await confirmAsk({ title: `Keep ${local.length} recording${local.length === 1 ? '' : 's'} only in the cloud?`, message: `The copies on this device (${fmtSize(local.reduce((n, r) => n + r.size, 0))}) are removed. The recordings stay in your OneDrive and are downloaded again when you play them.`, confirmLabel: 'Remove local copies' }))) return
    setBusy('all'); let n = 0
    for (const r of local) if (await dropLocalCopy(r.id)) n++
    setBusy(''); toast(`${n} local cop${n === 1 ? 'y' : 'ies'} removed`, 'ok')
  }
  if (!items.length) return null
  return (
    <div className="cleanup" data-testid="cleanup">
      <div className="row between wrap gap6">
        <h3 className="sub"><Icon name="sparkle" size={15} /> Cleanup assistant</h3>
        {local.length > 0 && <button className="btn sm" disabled={!!busy} onClick={() => void allCloudOnly()}><Icon name="cloud" size={14} />Keep all only in cloud ({fmtSize(local.reduce((n, r) => n + r.size, 0))})</button>}
      </div>
      <div className="seg three" role="tablist" aria-label="Cleanup view">
        <button role="tab" aria-selected={tab === 'largest'} className={tab === 'largest' ? 'on' : ''} onClick={() => setTab('largest')}><b>Largest</b></button>
        <button role="tab" aria-selected={tab === 'oldest'} className={tab === 'oldest' ? 'on' : ''} onClick={() => setTab('oldest')}><b>Oldest</b></button>
        <button role="tab" aria-selected={tab === 'duplicates'} className={tab === 'duplicates' ? 'on' : ''} onClick={() => setTab('duplicates')}><b>Duplicates{dups.length ? ` (${dups.reduce((n, g) => n + g.length - 1, 0)})` : ''}</b></button>
      </div>
      {rows.length === 0 ? <p className="hint">No duplicates found - no two recordings have the same size and length.</p> : (
        <ul className="cleanup-rows">
          {rows.map((r) => (
            <li key={r.id}>
              <button className="pl-open" onClick={() => openRecording(r.id)} aria-label={`Open ${r.title}`}><Thumb r={r} /><span><b>{r.title}</b><small>{fmtSize(r.size)} · {fmtDuration(r.durationMs)} · {fmtDate(r.createdAt)}{tab === 'duplicates' ? ' · same size and length as an older recording' : ''}</small></span></button>
              {r.hasLocal && r.status === 'cloud' && <button className="btn sm" disabled={!!busy} onClick={() => void cloudOnly(r)} title="Remove the copy on this device, keep the one in OneDrive"><Icon name="cloud" size={14} />Keep only in cloud</button>}
              <button className="btn sm danger-ghost" disabled={!!busy} onClick={() => void del(r)}><Icon name="trash" size={14} />Delete</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
