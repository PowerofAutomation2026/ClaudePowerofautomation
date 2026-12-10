import { useEffect, useState } from 'react'
import type { Settings } from '../types'
import { audit, auditStore, clearAudit, exportAuditCsv } from '../lib/audit'
import { fmtDate } from '../lib/format'
import { cleanFolder, DEFAULT_SETTINGS, settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { confirmAsk } from '../lib/ui'
import { cloudAvailable } from '../services/cloud'
import { bound } from '../services/connector'
import { libraryStore, refreshLibrary, retentionCleanup, userStore } from '../services/library'
import { Icon } from '../components/Icon'
import { Empty, Switch } from '../components/common'

const LABELS: Partial<Record<keyof Settings, string>> = {
  folder: 'OneDrive folder', keepLocal: 'Keep local copy', retentionDays: 'Local retention (days)', maxUploadMb: 'Max upload size (MB)', requireConsent: 'Require recording consent',
  watermark: 'Burn-in watermark', shareScope: 'Share-link scope', defaultSharing: 'Default sharing', displayName: 'Display name', storageBudgetGb: 'Storage budget (GB)', maxMinutes: 'Max length (min)', countdown: 'Countdown',
}

function change<K extends keyof Settings>(key: K, value: Settings[K]) {
  const old = settingsStore.get()[key]
  if (old === value) return
  settingsStore.set((s) => ({ ...s, [key]: value }))
  audit('settings changed', LABELS[key] ?? key, `${String(old)} → ${String(value)}`)
}

/** Text / number field that commits on blur or Enter, so the audit log gets one entry per change. */
function CommitInput({ id, value, onCommit, type = 'text', min, max, placeholder }: { id: string; value: string | number; onCommit: (v: string) => void; type?: string; min?: number; max?: number; placeholder?: string }) {
  const [draft, setDraft] = useState(String(value))
  useEffect(() => setDraft(String(value)), [value])
  return <input id={id} className="input" type={type} min={min} max={max} value={draft} placeholder={placeholder} onChange={(e) => setDraft(e.target.value)} onBlur={() => onCommit(draft)} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} />
}
const clampInt = (v: string, lo: number, hi: number, fallback: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback }

export function SettingsPage() {
  const s = useStore(settingsStore)
  const lib = useStore(libraryStore)
  const user = useStore(userStore)
  const log = useStore(auditStore)
  const [showAll, setShowAll] = useState(false)
  const rows = showAll ? log : log.slice(0, 12)

  const setFolder = (v: string) => {
    const next = cleanFolder(v)
    if (next === s.folder) return
    change('folder', next)
    if (cloudAvailable) void refreshLibrary()
    toast(`New recordings will be saved to ${next}. Existing recordings stay where they are.`, 'info')
  }
  const cleanup = async () => { const n = await retentionCleanup(); toast(n ? `Removed ${n} local cop${n === 1 ? 'y' : 'ies'} (cloud copies kept)` : 'Nothing to clean up', 'ok') }
  const wipeLog = async () => {
    if (await confirmAsk({ title: 'Clear the audit log?', message: 'All audit entries stored in this browser will be removed. Export a CSV first if you need a record.', confirmLabel: 'Clear log', danger: true })) clearAudit()
  }

  return (
    <div className="page">
      <div className="settings-grid">
        <section className="card">
          <div className="card-head"><h2><Icon name="cloud" />Storage</h2><span className={`pill mode-${lib.mode}`}>{lib.mode === 'cloud' ? (lib.syncing ? 'Syncing…' : 'Synced with your OneDrive') : lib.mode === 'offline' ? 'OneDrive unreachable' : lib.mode === 'error' ? 'Sync error' : 'Local mode'}</span></div>
          {!cloudAvailable && <p className="note"><Icon name="info" size={15} />Local mode: no OneDrive connection is bound, so recordings are kept in this browser only. Deploy with Deploy.cmd to enable cloud storage.</p>}
          {(lib.mode === 'offline' || lib.mode === 'error') && <p className="note err"><Icon name="alert" size={15} /><span>{lib.cloudError} <button className="link" onClick={() => void refreshLibrary(true)}>Try again</button></span></p>}
          {cloudAvailable && <p className="note"><Icon name="shield" size={15} />Your OneDrive is the source of truth: recordings, these settings and the audit log are stored in your own OneDrive folder (through your own connection) and come back after a refresh or on another device. Nobody else sees them unless you share a link.{lib.lastSync ? ` Last synced ${fmtDate(lib.lastSync)}.` : ''}</p>}
          <div className="field">
            <label htmlFor="folder">OneDrive folder path</label>
            <CommitInput id="folder" value={s.folder} onCommit={setFolder} placeholder={DEFAULT_SETTINGS.folder} />
            <span className="hint">Each recording is stored as <code>&lt;id&gt;.webm/.mp4</code> plus a small <code>&lt;id&gt;.json</code> with its details. The folder is created automatically.</span>
          </div>
          <div className="field">
            <label htmlFor="budget">Storage budget</label>
            <span className="unit-input"><CommitInput id="budget" type="number" min={1} max={1024} value={s.storageBudgetGb} onCommit={(v) => change('storageBudgetGb', clampInt(v, 1, 1024, s.storageBudgetGb))} /><span>GB</span></span>
            <span className="hint">Only used for the "storage used" bar on the dashboard. Nothing is deleted when you go over it.</span>
          </div>
          <Switch label="Keep a local copy after upload" hint="Faster playback and a safety net. Off = the local copy is removed once the upload succeeds." checked={s.keepLocal} onChange={(v) => change('keepLocal', v)} />
          <div className="field-pair">
            <div className="field">
              <label htmlFor="ret">Local retention</label>
              <span className="unit-input"><CommitInput id="ret" type="number" min={0} max={3650} value={s.retentionDays} onCommit={(v) => change('retentionDays', clampInt(v, 0, 3650, s.retentionDays))} /><span>days</span></span>
              <span className="hint">Local copies that are already in the cloud are removed after this time. 0 = never.</span>
            </div>
            <div className="field">
              <label htmlFor="maxup">Maximum upload size</label>
              <span className="unit-input"><CommitInput id="maxup" type="number" min={1} max={2000} value={s.maxUploadMb} onCommit={(v) => change('maxUploadMb', clampInt(v, 1, 2000, s.maxUploadMb))} /><span>MB</span></span>
              <span className="hint">Larger recordings stay on this device. Connector uploads become unreliable well above 100 MB.</span>
            </div>
          </div>
          <div className="row"><button className="btn" onClick={cleanup}><Icon name="trash" />Run cleanup now</button></div>
        </section>

        <section className="card">
          <div className="card-head"><h2><Icon name="shield" />Security</h2></div>
          <Switch label="Require recording consent" hint="A confirmation box must be ticked before every recording can start." checked={s.requireConsent} onChange={(v) => change('requireConsent', v)} />
          <Switch label="Burn-in watermark" hint="Your name and the date and time are drawn into every frame. Cannot be removed afterwards." checked={s.watermark} onChange={(v) => change('watermark', v)} />
          {!user.name && (
            <div className="field">
              <label htmlFor="dn">Your display name</label>
              <CommitInput id="dn" value={s.displayName} onCommit={(v) => change('displayName', v.trim().slice(0, 60))} placeholder="Used for the watermark and as the owner" />
            </div>
          )}
          <div className="field">
            <span className="label" id="ds-l">Default sharing for new recordings</span>
            <div className="seg" role="radiogroup" aria-labelledby="ds-l">
              <button role="radio" aria-checked={s.defaultSharing === 'private'} className={s.defaultSharing === 'private' ? 'on' : ''} onClick={() => change('defaultSharing', 'private')}>Private</button>
              <button role="radio" aria-checked={s.defaultSharing === 'org'} className={s.defaultSharing === 'org' ? 'on' : ''} onClick={() => change('defaultSharing', 'org')}>People in my organization with the link</button>
            </div>
          </div>
          <div className="field">
            <label htmlFor="scope">Share-link scope</label>
            <select id="scope" className="input select" value={s.shareScope} onChange={(e) => change('shareScope', e.target.value as Settings['shareScope'])}>
              <option value="Organization">Organization - sign-in required (recommended)</option>
              <option value="Anonymous">Anyone with the link - no sign-in</option>
            </select>
            {s.shareScope === 'Anonymous'
              ? <p className="note err"><Icon name="alert" size={15} />Anyone who gets the link can watch without signing in. Your tenant may block this kind of link.</p>
              : <span className="hint">Links are created by OneDrive in your name; your organization's sharing policies apply.{cloudAvailable && !bound('shareLink') ? ' (The share-link operation is not available in this deployment.)' : ''}</span>}
          </div>
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <h2><Icon name="list" />Audit log</h2>
          <div className="row gap6">
            <span className="hint">{log.length} entr{log.length === 1 ? 'y' : 'ies'} · stored in this browser</span>
            <button className="btn sm" onClick={exportAuditCsv} disabled={!log.length}><Icon name="download" size={14} />Export CSV</button>
            <button className="btn sm danger-ghost" onClick={wipeLog} disabled={!log.length}>Clear</button>
          </div>
        </div>
        {log.length === 0 ? <Empty icon="shield" title="No activity yet" text="Recording, uploading, sharing, deleting and settings changes are logged here." /> : (
          <div className="table-wrap">
            <table className="table compact">
              <thead><tr><th>When</th><th>Action</th><th>User</th><th>Recording / setting</th><th>Detail</th></tr></thead>
              <tbody>{rows.map((e, i) => (
                <tr key={`${e.at}-${i}`}><td className="nowrap">{fmtDate(e.at)}</td><td><span className={`badge act-${e.action.split(' ')[0]}`}>{e.action}</span></td><td>{e.user}</td><td>{e.target}</td><td className="dim">{e.detail}</td></tr>
              ))}</tbody>
            </table>
            {log.length > 12 && <button className="link pad" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer' : `Show all ${log.length}`}</button>}
          </div>
        )}
      </section>
    </div>
  )
}
