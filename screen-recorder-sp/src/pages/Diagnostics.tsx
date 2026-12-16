import { useEffect, useRef, useState } from 'react'
import { copyText } from '../lib/format'
import { getLog, logVersion, subscribeLog } from '../lib/oplog'
import { cleanFolder, settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { useSyncExternalStore } from 'react'
import { cloudAvailable, lastUploadCheck } from '../services/cloud'
import { dataSourceNames, hasConnectors, opBindings, uploadMechanism } from '../services/connector'
import { cloudStateInfo } from '../services/cloudstate'
import { libraryStore, refreshLibrary, repairCloudCopies, userStore } from '../services/library'
import { popoutStore, rememberedStrategy } from '../services/popout'
import { scopeName } from '../lib/scope'
import { oneDriveInfo, oneDriveStore } from '../services/onedrive'
import { brandStore, fullName, brandSource, logoIsPlaceholder } from '../lib/brand'
import { canCamera, canScreen, isMobile, devicesStore, inIframe, MIME_CANDIDATES, SCREEN_MIME_CANDIDATES, needsPopout, pickMime, policyAllows, recorderStore, refreshDevices, speechSupported } from '../services/recorder'
import { RELEASE } from '../components/Delight'
import { Icon } from '../components/Icon'

type Perm = 'granted' | 'denied' | 'prompt' | 'unknown'
async function perm(name: string): Promise<Perm> {
  try { return (await navigator.permissions.query({ name: name as PermissionName })).state as Perm } catch { return 'unknown' }
}
const Yes = ({ ok, text }: { ok: boolean | null; text?: string }) => (
  <span className={`badge ${ok === null ? 'st-local' : ok ? 'st-cloud' : 'st-failed'}`}><Icon name={ok === null ? 'info' : ok ? 'check' : 'x'} size={13} />{text ?? (ok === null ? 'Unknown' : ok ? 'Yes' : 'No')}</span>
)
const supported = (m: string) => { try { return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m) } catch { return false } }

export function Diagnostics() {
  const lib = useStore(libraryStore)
  const user = useStore(userStore)
  const dev = useStore(devicesStore)
  const pop = useStore(popoutStore)
  const brand = useStore(brandStore)
  useStore(oneDriveStore)
  const rec = useStore(recorderStore)
  const s = useStore(settingsStore)
  useSyncExternalStore(subscribeLog, logVersion, logVersion)
  const [perms, setPerms] = useState<{ camera: Perm; microphone: Perm }>({ camera: 'unknown', microphone: 'unknown' })
  const [repair, setRepair] = useState('')
  const [repairing, setRepairing] = useState(false)
  const logRef = useRef<HTMLPreElement>(null)
  const lines = getLog()

  useEffect(() => { void refreshDevices(); void Promise.all([perm('camera'), perm('microphone')]).then(([camera, microphone]) => setPerms({ camera, microphone })) }, [])
  useEffect(() => { const el = logRef.current; if (el) el.scrollTop = el.scrollHeight }, [lines.length])

  const ops = opBindings()
  const chk = lastUploadCheck()
  const lastCheckText = () => !chk ? 'no upload verified yet on this device'
    : `${chk.ok === null ? 'NOT VERIFIED' : chk.ok ? 'OK' : 'FAILED'} - ${chk.name}: sent ${chk.sent} bytes, OneDrive stored ${chk.stored ?? 'an unknown number of'} bytes (${chk.note}) at ${chk.at}`
  const md = navigator.mediaDevices
  const env: [string, string][] = [
    ['Build', `${__BUILD__} (version ${__VERSION__}; script ${(document.querySelector('script[type="module"][src]') as HTMLScriptElement | null)?.src.split('/').pop() ?? 'inline'})`],
    ['What\'s new / tour', `What's new ${s.seenVersion === RELEASE ? `seen for v${RELEASE}` : `NOT shown yet for v${RELEASE} (last seen: ${s.seenVersion || 'never'})`}; tour ${s.tourVersion === RELEASE ? `done for v${RELEASE}` : `NOT done yet for v${RELEASE} (last: ${s.tourVersion || (s.toured ? 'an older version' : 'never')})`}; theme ${s.theme}`],
    ['Storage mode', lib.mode === 'cloud' ? 'Cloud (OneDrive for Business) - OneDrive is the source of truth' : lib.mode === 'offline' ? `Cloud unreachable: ${lib.cloudError}` : lib.mode === 'error' ? `Sync error: ${lib.cloudError}` : 'Local mode (no connectors bound)'],
    ['Data scope', cloudAvailable ? `Your OneDrive: ${cleanFolder(s.folder)} (your own connection; only your recordings are shown)` : `This browser only: ${scopeName()}`],
    ['Last sync', lib.lastSync ? `${lib.lastSync} - ${lib.syncDetail}` : lib.syncDetail || 'not yet'],
    ['OneDrive web address', oneDriveInfo()],
    ['Upload mechanism', uploadMechanism()],
    ['Last upload check', lastCheckText()],
    ['Settings / audit in OneDrive', cloudAvailable ? `${cloudStateInfo.settings} / ${cloudStateInfo.audit}` : 'n/a (Local mode)'],
    ['Data sources', dataSourceNames.join(', ') || 'none'],
    ['Current user', user.resolved ? `${user.name || '(no name)'}${user.upn ? ` <${user.upn}>` : ''} (from ${user.source})` : 'resolving…'],
    ['User id / local data scope', `${user.id || '-'} / ${scopeName()}`],
    ['Branding', `${fullName()} - source: ${brandSource()}; logo: ${brand.uploaded ? 'uploaded by you (OneDrive)' : brand.packagedLogo ? `bundled file${logoIsPlaceholder() ? ' (PLACEHOLDER - replace src/brand/logo.svg with the official logo)' : ''}` : 'none (neutral mark)'}`],
    ['Platform', `${isMobile ? 'Mobile (phone / tablet)' : 'Desktop'} · ${navigator.maxTouchPoints > 0 ? 'touch' : 'no touch'} · ${window.innerWidth}×${window.innerHeight}`],
    ['Screen recording (getDisplayMedia)', canScreen ? 'available' : 'NOT available - camera, device-camera and import only'],
    ['Live camera (getUserMedia)', canCamera ? 'available' : 'NOT available - use "Record with device camera" / "Import video"'],
    ['Running in an iframe', inIframe ? 'yes (Power Apps host frame)' : 'no (own window)'],
    ['Screen capture strategy', `${needsPopout() ? 'pop-out window required (the frame blocks display-capture)' : canScreen ? 'direct (in this window)' : 'none'}; last used: ${pop.last || (rec.pipeline ? 'direct' : 'none yet')}; remembered: ${rememberedStrategy() || 'none'}`],
    ['Last recording pipeline', rec.pipeline || 'none yet'],
    ['Secure context', window.isSecureContext ? 'yes' : 'NO - camera and screen capture need HTTPS'],
    ['Recordings', `${lib.items.length} (${lib.items.filter((r) => r.hasLocal).length} with a local copy)`],
    ['Browser', navigator.userAgent],
  ]
  const caps: { label: string; ok: boolean | null; text?: string }[] = [
    { label: 'Camera / microphone API (getUserMedia)', ok: !!md?.getUserMedia },
    { label: 'Screen capture API (getDisplayMedia)', ok: !!md?.getDisplayMedia },
    { label: 'MediaRecorder', ok: typeof MediaRecorder !== 'undefined' },
    { label: 'Camera permission', ok: perms.camera === 'unknown' || perms.camera === 'prompt' ? null : perms.camera === 'granted', text: perms.camera === 'prompt' ? 'Will ask' : perms.camera },
    { label: 'Microphone permission', ok: perms.microphone === 'unknown' || perms.microphone === 'prompt' ? null : perms.microphone === 'granted', text: perms.microphone === 'prompt' ? 'Will ask' : perms.microphone },
    { label: 'Frame policy allows camera', ok: policyAllows('camera') },
    { label: 'Frame policy allows microphone', ok: policyAllows('microphone') },
    { label: 'Frame policy allows screen capture', ok: policyAllows('display-capture') },
    { label: 'Live captions (Web Speech API)', ok: speechSupported },
    { label: 'Cameras found', ok: dev.cams.length > 0, text: String(dev.cams.length) },
    { label: 'Microphones found', ok: dev.mics.length > 0, text: String(dev.mics.length) },
  ]
  const chosen = pickMime()
  const screenMime = SCREEN_MIME_CANDIDATES.find(supported) ?? ''

  const copy = async () => {
    const text = [
      '=== Video Recorder diagnostics ===', new Date().toISOString(), '',
      ...env.map(([k, v]) => `${k}: ${v}`), '',
      '--- Connector operations ---', ...ops.map((o) => `${o.bound ? 'BOUND  ' : 'MISSING'} ${o.key} (${o.connector}${o.required ? ', required' : ''}) ${o.bound ?? ''}`), '',
      '--- Capture ---', ...caps.map((c) => `${c.label}: ${c.text ?? (c.ok === null ? 'unknown' : c.ok ? 'yes' : 'no')}`), '',
      '--- MIME types ---', ...MIME_CANDIDATES.map((m) => `${supported(m) ? 'yes' : 'no '} ${m}${m === chosen ? '  <- camera' : ''}${m === screenMime ? '  <- screen (always through the fixed-size canvas)' : ''}`), '',
      '--- Operation log ---', ...lines,
    ].join('\n')
    toast((await copyText(text)) ? 'Diagnostics copied to the clipboard' : 'Copy was blocked by the browser', 'ok')
  }
  const runRepair = async () => {
    setRepairing(true); setRepair('Checking the cloud copies…')
    try {
      const r = await repairCloudCopies(setRepair)
      const text = `${r.checked} checked: ${r.ok} fine, ${r.repaired} repaired, ${r.failed} failed${r.details.length ? ` - ${r.details.join(' | ')}` : ''}`
      setRepair(text)
      toast(r.failed ? `Repair finished with ${r.failed} problem${r.failed === 1 ? '' : 's'} - see Diagnostics` : r.repaired ? `${r.repaired} cloud cop${r.repaired === 1 ? 'y' : 'ies'} repaired` : 'All cloud copies are fine - nothing to repair', r.failed ? 'err' : 'ok')
    } catch (e) { setRepair(`Repair failed: ${String((e as Error)?.message ?? e)}`); toast('Repair failed - see Diagnostics', 'err') }
    setRepairing(false)
  }

  return (
    <div className="page">
      <div className="row between">
        <p className="lead">Everything needed to see why something does not work. Nothing on this page leaves your browser unless you copy it.</p>
        <div className="row gap6">
          {cloudAvailable && <button className="btn" onClick={() => void refreshLibrary(true)} disabled={lib.syncing}><Icon name="refresh" className={lib.syncing ? 'spin' : ''} />Test OneDrive</button>}
          <button className="btn primary" onClick={copy}><Icon name="copy" />Copy diagnostics</button>
        </div>
      </div>

      <div className="settings-grid">
        <section className="card">
          <div className="card-head"><h2><Icon name="info" />Environment</h2></div>
          <dl className="facts wide">{env.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
        </section>
        <section className="card">
          <div className="card-head"><h2><Icon name="camera" />Capture</h2></div>
          <ul className="checks">{caps.map((c) => <li key={c.label}><span>{c.label}</span><Yes ok={c.ok} text={c.text} /></li>)}</ul>
          <h3 className="sub">Recording formats</h3>
          <ul className="checks">{MIME_CANDIDATES.map((m) => <li key={m}><code>{m}</code><span className="row gap6">{m === chosen && <span className="pill">camera</span>}{m === screenMime && <span className="pill">screen</span>}<Yes ok={supported(m)} /></span></li>)}</ul>
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <h2><Icon name="bolt" />Connector operations</h2>
          <span className="hint">{hasConnectors ? `${ops.filter((o) => o.bound).length} of ${ops.length} bound` : 'No connectors in this build - Local mode'}</span>
        </div>
        <div className="table-wrap">
          <table className="table compact">
            <thead><tr><th>Operation</th><th>Connector</th><th>Needed</th><th>Status</th><th>Bound to</th></tr></thead>
            <tbody>{ops.map((o) => (
              <tr key={o.key}><td>{o.label}</td><td>{o.connector}</td><td>{o.required ? 'Required' : 'Optional'}</td>
                <td>{o.bound ? <span className="badge st-cloud"><Icon name="check" size={13} />Bound</span> : <span className={`badge ${hasConnectors && o.required ? 'st-failed' : 'st-local'}`}><Icon name="x" size={13} />Missing</span>}</td>
                <td className="dim mono">{o.bound ?? '-'}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <div className="row between pad-top" data-testid="upload-diag">
          <span className="hint">
            <strong>Uploads:</strong> {uploadMechanism()}<br />
            <strong>Last upload check:</strong> <span data-testid="upload-check">{lastCheckText()}</span>
            {repair && <><br /><strong>Repair:</strong> <span data-testid="repair-result">{repair}</span></>}
          </span>
          {cloudAvailable && <button className="btn sm" onClick={() => void runRepair()} disabled={repairing} title="Finds cloud copies that an older version stored as text instead of video and uploads them again correctly"><Icon name="refresh" className={repairing ? 'spin' : ''} />Repair cloud copies</button>}
        </div>
      </section>

      <section className="card">
        <div className="card-head"><h2><Icon name="pulse" />Operation log</h2><span className="hint">{lines.length} lines</span></div>
        <pre className="log" ref={logRef} tabIndex={0} aria-label="Operation log">{lines.length ? lines.join('\n') : 'Nothing logged yet. Connector calls and recorder events appear here.'}</pre>
      </section>
    </div>
  )
}
