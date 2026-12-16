import { useEffect, useState } from 'react'
import type { Settings } from '../types'
import { audit, auditStore, exportAuditCsv } from '../lib/audit'
import { fmtDate, fmtSize } from '../lib/format'
import { settingsStore } from '../lib/settings'
import { openFolderInSharePoint } from '../lib/spUrl'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { confirmAsk } from '../lib/ui'
import { userDir } from '../services/cloudstate'
import { dropLocalCopy, libraryStore, refreshLibrary, retentionCleanup, userStore } from '../services/library'
import { forgetLocation, locationStore, presetSite, retentionLabel } from '../services/location'
import { cloudAvailable, restAvailable } from '../services/sp'
import { useSpBroken } from '../services/connector'
import { ENV_VARS, orgStore } from '../services/orgconfig'
import { openOrgSetup } from '../lib/ui'
import { TEXT_SIZES } from '../lib/settings'
import { Icon } from '../components/Icon'
import { Empty, Switch } from '../components/common'
import { BrandLogo, BrandName } from '../components/Brand'
import { brandColors, brandStore, contrast, fullName, isHex, logoIsPlaceholder, onColor, orgName, type BrandColors } from '../lib/brand'

const LABELS: Partial<Record<keyof Settings, string>> = {
  keepLocal: 'Keep a copy on this device', retentionDays: 'Device copy retention (days)', maxUploadMb: 'Max upload size (MB)', requireConsent: 'Require recording consent',
  watermark: 'Burn-in watermark', watermarkOrg: 'Watermark organisation prefix', displayName: 'Display name', storageBudgetGb: 'Storage budget (GB)', maxMinutes: 'Max length (min)', countdown: 'Countdown',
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
  const c = brandColors()
  const custom = !!s.brandColors
  const setColor = (k: keyof BrandColors, v: string) => {
    if (!c || !isHex(v)) return
    settingsStore.set((x) => ({ ...x, brandColors: { ...c, [k]: v } }))
  }
  const resetColors = () => { if (!custom) return; settingsStore.set((x) => ({ ...x, brandColors: null })); audit('settings changed', 'Brand colours', 'reset to the packaged defaults'); toast('Colours reset to the packaged defaults', 'ok') }
  const on = c ? onColor(c.primary, c.primaryDark) : '#ffffff'
  const ratio = c ? Math.min(contrast(on, c.primary), contrast(on, c.primaryDark)) : 0
  return (
    <section className="card">
      <div className="card-head"><h2><Icon name="sparkle" />Branding</h2><span className="hint">{b.source}{custom ? ' + your colours' : ''}</span></div>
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
          <span className="hint">{logoIsPlaceholder() ? 'A neutral placeholder logo is packaged. ' : ''}To use your organisation's official, brand-approved logo, replace <code>src/brand/logo.svg</code> and <code>src/brand/logo-mark.svg</code> (or run the deploy script with <code>-LogoPath</code>) and redeploy - the files are compiled into the app.</span>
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
      <p className="hint">Shown as "{fullName()}" in the navigation, the dashboard, the first-run tour, the capture pop-out, share emails and the browser title.</p>
    </section>
  )
}

/** Where recordings go, and the copies cached on this device. */
function Storage() {
  const s = useStore(settingsStore)
  const spBroken = useSpBroken()
  const org = useStore(orgStore)
  const central = org.status === 'configured' || org.status === 'unconfigured'
  const changeForAll = async () => {
    if (org.status === 'configured' && !(await confirmAsk({ title: 'Change the site for everyone?', message: `All users of this app will save new recordings to the site you choose next. Recordings already saved stay in ${org.cfg?.site ?? 'the current site'} and are no longer listed in the app.`, confirmLabel: 'Choose a new site' }))) return
    openOrgSetup(true)
  }
  const lib = useStore(libraryStore)
  const loc = useStore(locationStore)
  const cached = lib.items.filter((r) => r.hasLocal && r.status === 'cloud')
  const cachedBytes = cached.reduce((n, r) => n + r.size, 0)
  const dir = userDir()
  const changeLocation = async () => {
    if (!(await confirmAsk({ title: 'Save new recordings somewhere else?', message: 'Recordings that are already saved stay where they are - they are permanent records. Only new recordings go to the place you choose next, and your library then shows the recordings of that place.', confirmLabel: 'Choose another place' }))) return
    forgetLocation()
  }
  const clearCache = async () => {
    if (!cached.length) { toast('No device copies to clear.', 'info'); return }
    if (!(await confirmAsk({ title: `Clear ${cached.length} device cop${cached.length === 1 ? 'y' : 'ies'}?`, message: `This frees ${fmtSize(cachedBytes)} in this browser. The records themselves stay in SharePoint untouched and are fetched again when you play them.`, confirmLabel: 'Clear device copies' }))) return
    let n = 0
    for (const r of cached) if (await dropLocalCopy(r.id)) n++
    toast(`${n} device cop${n === 1 ? 'y' : 'ies'} cleared - the records stay in SharePoint`, 'ok')
  }
  const cleanup = async () => { const n = await retentionCleanup(); toast(n ? `Cleared ${n} device cop${n === 1 ? 'y' : 'ies'} (records stay in SharePoint)` : 'Nothing to clear', 'ok') }
  return (
    <section className="card" data-testid="storage-card">
      <div className="card-head"><h2><Icon name="site" />Storage</h2><span className={`pill mode-${lib.mode}`}>{lib.mode === 'cloud' ? (lib.syncing ? 'Syncing…' : 'Saved to SharePoint') : lib.mode === 'setup' ? 'Choose where to save' : lib.mode === 'offline' ? 'SharePoint unreachable' : lib.mode === 'error' ? 'SharePoint problem' : 'Local mode'}</span></div>
      {spBroken && <p className="note err" data-testid="storage-broken"><Icon name="alert" size={15} />SharePoint is not usable in this app yet, so recordings are kept in this browser only. Run Deploy.cmd again and give it any SharePoint site when it asks - details are in the notice at the top of the page.</p>}
      {!cloudAvailable && !spBroken && <p className="note"><Icon name="info" size={15} />Local mode: the SharePoint connector is not part of this build, so recordings are kept in this browser only. Deploy with Deploy.cmd to save to SharePoint.</p>}
      {(lib.mode === 'offline' || lib.mode === 'error') && <p className="note err"><Icon name="alert" size={15} /><span>{lib.cloudError} <button className="link" onClick={() => void refreshLibrary(true)}>Try again</button></span></p>}
      {cloudAvailable && (
        <div className="where" data-testid="where">
          {loc.loc ? <>
            <dl className="facts">
              <div><dt>Site</dt><dd><a href={loc.loc.site} target="_blank" rel="noreferrer">{loc.loc.siteTitle || loc.loc.site}</a><small className="hint block mono">{loc.loc.site}</small></dd></div>
              <div><dt>Library</dt><dd>{loc.loc.library}</dd></div>
              {dir && <div><dt>Your folder</dt><dd className="mono small">{dir}/&lt;year&gt;/&lt;month&gt;</dd></div>}
              <div><dt>Chosen</dt><dd>{org.status === 'configured' ? 'for everyone, by an administrator' : loc.loc.source === 'preset' ? 'by your administrator (fixed)' : loc.loc.source === 'found' ? 'found automatically' : 'by you'}</dd></div>
              {retentionLabel() && <div><dt>Retention label</dt><dd>{retentionLabel()} <small className="hint">(applied after each upload, best effort)</small></dd></div>}
            </dl>
            <div className="row gap6 wrap">
              {dir && <a className="btn sm" href={openFolderInSharePoint(loc.loc.site, `${dir}/x`)} target="_blank" rel="noreferrer"><Icon name="folderOpen" size={14} />Open my folder in SharePoint</a>}
              {!presetSite && !central && <button className="btn sm" onClick={() => void changeLocation()} data-testid="change-location"><Icon name="refresh" size={14} />Change…</button>}
            </div>
          </> : <p className="note"><Icon name="info" size={15} /><span>{loc.status === 'checking' ? 'Looking for the place where recordings are saved…' : loc.error || 'No place to save has been chosen yet.'} {loc.status !== 'checking' && !presetSite && !central && <button className="link" onClick={forgetLocation}>Choose now</button>}</span></p>}
          {central && (
            <div className="admin-box" data-testid="admin-box">
              <h3><Icon name="shield" size={15} />Admin</h3>
              <span className="hint">{org.status === 'configured'
                ? <>The storage place is one setting for the whole organisation ({org.source}). Users are never asked.</>
                : <>Setup not finished: no SharePoint site has been set for this environment yet ({org.detail}).</>}</span>
              {org.admin === false
                ? <span className="hint" data-testid="admin-readonly"><Icon name="lock" size={13} /> Read-only: only a System Administrator or System Customizer of this environment can change it.</span>
                : <div className="row gap6 wrap"><button className="btn sm" onClick={() => void changeForAll()} data-testid="admin-change"><Icon name="settings" size={14} />{org.status === 'configured' ? 'Change for everyone…' : 'Set up now…'}</button>{org.admin === null && <span className="hint">Needs the System Administrator or System Customizer role.</span>}</div>}
              <span className="hint mono small">{ENV_VARS.site} · {ENV_VARS.library} · {ENV_VARS.label}</span>
            </div>
          )}
          <p className="note"><Icon name="lock" size={15} /><span>Saved recordings are permanent records. This app has no way to change, rename or delete them. Retention and deletion are governed by your organisation in Microsoft Purview and by the permissions of the SharePoint library.{!restAvailable ? ' ("Send an HTTP request to SharePoint" is not available in this build: creating a library, retention labels and sharing links are limited.)' : ''}</span></p>
        </div>
      )}
      <h3 className="side-h"><Icon name="device" size={16} />Copies on this device (cache)</h3>
      <p className="hint">For fast playback the browser keeps a copy of your recordings. These are caches, not records - clearing them never touches SharePoint. {cached.length} cop{cached.length === 1 ? 'y' : 'ies'}, {fmtSize(cachedBytes)}.</p>
      <Switch label="Keep a copy on this device after saving" hint="Off = the device copy is cleared as soon as the recording is safely in SharePoint." checked={s.keepLocal} onChange={(v) => change('keepLocal', v)} />
      <div className="field-pair">
        <div className="field">
          <label htmlFor="ret">Clear device copies after</label>
          <span className="unit-input"><CommitInput id="ret" type="number" min={0} max={3650} value={s.retentionDays} onCommit={(v) => change('retentionDays', clampInt(v, 0, 3650, s.retentionDays))} /><span>days</span></span>
          <span className="hint">Only copies of recordings that are in SharePoint. 0 = never.</span>
        </div>
        <div className="field">
          <label htmlFor="maxup">Maximum upload size</label>
          <span className="unit-input"><CommitInput id="maxup" type="number" min={1} max={2000} value={s.maxUploadMb} onCommit={(v) => change('maxUploadMb', clampInt(v, 1, 2000, s.maxUploadMb))} /><span>MB</span></span>
          <span className="hint">Larger recordings stay on this device. Connector uploads become unreliable well above 100 MB.</span>
        </div>
      </div>
      <div className="field">
        <label htmlFor="budget">Storage guide value</label>
        <span className="unit-input"><CommitInput id="budget" type="number" min={1} max={1024} value={s.storageBudgetGb} onCommit={(v) => change('storageBudgetGb', clampInt(v, 1, 1024, s.storageBudgetGb))} /><span>GB</span></span>
        <span className="hint">Only used for the bar on the dashboard.</span>
      </div>
      <div className="row gap6 wrap"><button className="btn" onClick={() => void clearCache()} data-testid="clear-cache"><Icon name="device" />Clear device copies now</button><button className="btn" onClick={() => void cleanup()}>Apply the day limit now</button></div>
    </section>
  )
}

export function SettingsPage() {
  const s = useStore(settingsStore)
  const user = useStore(userStore)
  const log = useStore(auditStore)
  const [showAll, setShowAll] = useState(false)
  const rows = showAll ? log : log.slice(0, 12)

  return (
    <div className="page">
      <div className="settings-grid">
        <Storage />
        <section className="card" data-testid="display-card">
          <div className="card-head"><h2><Icon name="search" />Display</h2><span className="hint">On this device</span></div>
          <div className="field">
            <span className="label" id="ts-label">Text size</span>
            <div className="seg four" role="group" aria-labelledby="ts-label" data-testid="text-size">
              {TEXT_SIZES.map((n) => <button key={n} className={s.textSize === n ? 'on' : ''} aria-pressed={s.textSize === n} onClick={() => change('textSize', n)} data-size={n}><b>{n}%</b></button>)}
            </div>
            <p className="hint">Makes everything in the app smaller or larger. If the whole app still looks tiny, the browser zoom is probably below 100% - press Ctrl+0 to reset it.</p>
          </div>
        </section>
        <section className="card">
          <div className="card-head"><h2><Icon name="shield" />Security</h2></div>
          <Switch label="Require recording consent" hint="A confirmation box must be ticked before every recording can start." checked={s.requireConsent} onChange={(v) => change('requireConsent', v)} />
          <Switch label="Burn-in watermark" hint="Your name and the date and time are drawn into every frame. Cannot be removed afterwards." checked={s.watermark} onChange={(v) => change('watermark', v)} />
          {orgName() && <Switch label={`Start the watermark with "${orgName()} internal"`} hint={`Burned-in text becomes "${orgName()} internal · your name · date and time".`} checked={s.watermarkOrg} disabled={!s.watermark} onChange={(v) => change('watermarkOrg', v)} />}
          {!user.name && (
            <div className="field">
              <label htmlFor="dn">Your display name</label>
              <CommitInput id="dn" value={s.displayName} onCommit={(v) => change('displayName', v.trim().slice(0, 60))} placeholder="Used for the watermark and as the owner" />
            </div>
          )}
          <p className="note"><Icon name="users" size={15} /><span>Everything runs with <b>your own</b> SharePoint connection - never a shared or service account. You see only the recordings in your own folder; what other people can open in SharePoint is decided by the library's permissions.</span></p>
          <p className="note"><Icon name="shield" size={15} /><span>Every recording is sealed with a SHA-256 fingerprint when it is saved. The player re-checks it on every playback, and the record certificate prints it.</span></p>
        </section>
      </div>

      <Branding />

      <section className="card">
        <div className="card-head">
          <h2><Icon name="list" />Audit log</h2>
          <div className="row gap6">
            <span className="hint">{log.length} entr{log.length === 1 ? 'y' : 'ies'}{cloudAvailable ? ' · append-only files in your SharePoint folder (_audit)' : ' · stored in this browser'}</span>
            <button className="btn sm" onClick={exportAuditCsv} disabled={!log.length}><Icon name="download" size={14} />Export CSV</button>
          </div>
        </div>
        {log.length === 0 ? <Empty icon="shield" title="No activity yet" text="Recording, saving, sharing, verifying and settings changes are logged here. The log can only grow." /> : (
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
