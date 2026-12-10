import { useEffect, useRef, useState } from 'react'
import type { Settings } from '../types'
import { audit, auditStore, clearAudit, exportAuditCsv } from '../lib/audit'
import { fmtDate } from '../lib/format'
import { cleanFolder, DEFAULT_SETTINGS, settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { CleanupAssistant } from '../components/CleanupAssistant'
import { toast } from '../lib/toast'
import { confirmAsk } from '../lib/ui'
import { cloudAvailable } from '../services/cloud'
import { bound } from '../services/connector'
import { libraryStore, refreshLibrary, retentionCleanup, userStore } from '../services/library'
import { Icon } from '../components/Icon'
import { Empty, Switch } from '../components/common'
import { BrandLogo, BrandName } from '../components/Brand'
import { brandColors, brandStore, contrast, fullName, isHex, onColor, orgName, type BrandColors } from '../lib/brand'
import { removeBrandLogo, uploadBrandLogo } from '../services/brandcloud'

const LABELS: Partial<Record<keyof Settings, string>> = {
  folder: 'OneDrive folder', keepLocal: 'Keep local copy', retentionDays: 'Local retention (days)', maxUploadMb: 'Max upload size (MB)', requireConsent: 'Require recording consent',
  watermark: 'Burn-in watermark', watermarkOrg: 'Watermark organisation prefix', shareScope: 'Share-link scope', defaultSharing: 'Default sharing', displayName: 'Display name', storageBudgetGb: 'Storage budget (GB)', maxMinutes: 'Max length (min)', countdown: 'Countdown',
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

const COLOR_LABELS: Record<keyof BrandColors, string> = { primary: 'Primary', primaryDark: 'Primary (dark)', accent: 'Accent' }

function Branding() {
  const s = useStore(settingsStore)
  const b = useStore(brandStore)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const c = brandColors()
  const custom = !!s.brandColors
  const setColor = (k: keyof BrandColors, v: string) => {
    if (!c || !isHex(v)) return
    settingsStore.set((x) => ({ ...x, brandColors: { ...c, [k]: v } }))
  }
  const resetColors = () => { if (!custom) return; settingsStore.set((x) => ({ ...x, brandColors: null })); audit('settings changed', 'Brand colours', 'reset to the packaged defaults'); toast('Colours reset to the packaged defaults', 'ok') }
  const upload = async (f: File | undefined) => {
    if (!f) return
    setBusy(true)
    try { toast(`Logo saved to ${await uploadBrandLogo(f)}`, 'ok') }
    catch (e) { toast(String((e as Error)?.message ?? e), 'err') }
    finally { setBusy(false) }
  }
  const on = c ? onColor(c.primary, c.primaryDark) : '#ffffff'
  const ratio = c ? Math.min(contrast(on, c.primary), contrast(on, c.primaryDark)) : 0
  return (
    <section className="card">
      <div className="card-head"><h2><Icon name="sparkle" />Branding</h2><span className="hint">{b.source}{b.uploaded ? ' + your uploaded logo' : ''}{custom ? ' + your colours' : ''}</span></div>
      <div className="brand-preview" aria-label="Brand preview">
        <BrandLogo size={44} /><BrandName />
        <span className="grow" />
        <button className="btn primary" tabIndex={-1} aria-hidden="true">Primary button</button>
        <button className="rec-btn" tabIndex={-1} aria-hidden="true"><span className="rec-btn-dot" /><span>Record</span></button>
      </div>
      {c && <p className="hint">Text on the brand colour is {on === '#ffffff' ? 'white' : 'dark'} - contrast <b className={ratio >= 4.5 ? 'contrast-ok' : 'contrast-bad'}>{ratio.toFixed(1)}:1</b> {ratio >= 4.5 ? '(passes WCAG AA)' : ratio >= 3 ? '(AA for large text only - pick a darker "Primary (dark)" for small text)' : '(too low - pick different colours)'}. Colours are adjusted automatically where they are used as text on the dark or light theme.</p>}
      <div className="field-pair pad-top">
        <div className="field">
          <span className="label">Logo</span>
          <div className="row gap6 wrap">
            <input ref={file} type="file" accept=".svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void upload(f) }} />
            <button className="btn" onClick={() => file.current?.click()} disabled={busy}><Icon name="upload" />{busy ? 'Saving…' : 'Upload logo'}</button>
            {b.uploaded && <button className="btn" onClick={() => { removeBrandLogo(); toast('Using the packaged logo again', 'ok') }}>Use packaged logo</button>}
          </div>
          <span className="hint">Use your organisation's official, brand-approved logo file (SVG or PNG, up to 400 KB). {cloudAvailable ? 'It is stored in your own OneDrive under <folder>/brand and replaces the packaged logo for you.' : 'Local mode: it is kept in this browser.'} To change it for everyone, replace the files in <code>src/brand</code> and redeploy (they are compiled into the app).</span>
        </div>
        <div className="field">
          <div className="row between"><span className="label">Colours</span><button className="btn sm" onClick={resetColors} disabled={!custom}>Reset to packaged defaults</button></div>
          {c ? (
            <div className="color-row">
              {(Object.keys(COLOR_LABELS) as (keyof BrandColors)[]).map((k) => (
                <label key={k} className="color-field"><input type="color" value={c[k].length === 4 ? `#${c[k].slice(1).split('').map((x) => x + x).join('')}` : c[k].toLowerCase()} onChange={(e) => setColor(k, e.target.value)} aria-label={`${COLOR_LABELS[k]} colour`} /><span><b>{COLOR_LABELS[k]}</b><code>{c[k].toUpperCase()}</code></span></label>
              ))}
            </div>
          ) : <p className="hint">No brand colours are bundled (src/brand/brand.json) - the neutral theme is used.</p>}
          <span className="hint">Take the exact values from your brand guidelines; the packaged ones are approximations.</span>
        </div>
      </div>
      {orgName() && <Switch label={`Start the watermark with "${orgName()} internal"`} hint={`Burned-in text becomes "${orgName()} internal · your name · date and time". Needs "Burn-in watermark" to be on.`} checked={s.watermarkOrg} disabled={!s.watermark} onChange={(v) => change('watermarkOrg', v)} />}
      <p className="hint">Shown as "{fullName()}" in the navigation, the dashboard, the first-run tour, the capture pop-out, share emails and the browser title.</p>
    </section>
  )
}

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
    if (await confirmAsk({ title: 'Clear the audit log?', message: 'All of your audit entries will be removed. Export a CSV first if you need a record.', confirmLabel: 'Clear log', danger: true })) clearAudit()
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
          <CleanupAssistant />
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

      <Branding />

      <section className="card">
        <div className="card-head">
          <h2><Icon name="list" />Audit log</h2>
          <div className="row gap6">
            <span className="hint">{log.length} entr{log.length === 1 ? 'y' : 'ies'}{cloudAvailable ? ' · kept in your OneDrive' : ' · stored in this browser'}</span>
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
