import { useEffect, useRef, useState } from 'react'
import { copyText } from '../lib/format'
import { getLog, logVersion, subscribeLog } from '../lib/oplog'
import { settingsStore } from '../lib/settings'
import { mediaPolicy } from '../lib/media'
import { useStore } from '../lib/store'
import { dvTables, ENV_VARS, orgStore } from '../services/orgconfig'
import { toast } from '../lib/toast'
import { useSyncExternalStore } from 'react'
import { cloudAvailable, lastUploadCheck, restAvailable, restLog } from '../services/sp'
import { calledOps, connectorProblem, dataSourceNames, hasConnectors, opBindings, rawSchema, spBroken, spSummary, downloadMechanism, uploadMechanism } from '../services/connector'
import { cloudStateInfo, userDir } from '../services/cloudstate'
import { libraryStore, refreshLibrary, userStore } from '../services/library'
import { locationStore, presetLibrary, presetSite, retentionLabel } from '../services/location'
import { scopeName } from '../lib/scope'
import { brandStore, fullName, brandSource, logoIsPlaceholder } from '../lib/brand'
import { canCamera, canMic, isMobile, devicesStore, inIframe, MIME_CANDIDATES, pickMime, policyAllows, recorderStore, refreshDevices, speechSupported } from '../services/recorder'
import { RELEASE } from '../components/Delight'
import { maskCost, segStore, wasmBlocked } from '../services/segment'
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
  const brand = useStore(brandStore)
  const media = useStore(mediaPolicy)
  const loc = useStore(locationStore)
  const rec = useStore(recorderStore)
  const s = useStore(settingsStore)
  useSyncExternalStore(subscribeLog, logVersion, logVersion)
  const [mic, setMic] = useState<Perm>('unknown')
  const [cam, setCam] = useState<Perm>('unknown')
  const logRef = useRef<HTMLPreElement>(null)
  const lines = getLog()

  useEffect(() => { void refreshDevices(); void perm('microphone').then(setMic); void perm('camera').then(setCam) }, [])
  useEffect(() => { const el = logRef.current; if (el) el.scrollTop = el.scrollHeight }, [lines.length])

  const ops = opBindings()
  const chk = lastUploadCheck()
  const lastCheckText = () => !chk ? 'no upload verified yet on this device'
    : `${chk.ok === null ? 'NOT VERIFIED' : chk.ok ? 'OK' : 'FAILED'} - ${chk.name}: sent ${chk.sent} bytes, SharePoint stored ${chk.stored ?? 'an unknown number of'} bytes (${chk.note}) at ${chk.at}`
  const md = navigator.mediaDevices
  const org = useStore(orgStore)
  const dv = dvTables()
  const env: [string, string][] = [
    ['Build', `${__BUILD__} (version ${__VERSION__}; script ${(document.querySelector('script[type="module"][src]') as HTMLScriptElement | null)?.src.split('/').pop() ?? 'inline'})`],
    ['What\'s new / tour', `What's new ${s.seenVersion === RELEASE ? `seen for v${RELEASE}` : `NOT shown yet for v${RELEASE} (last seen: ${s.seenVersion || 'never'})`}; tour ${s.tourVersion === RELEASE ? `done for v${RELEASE}` : `NOT done yet for v${RELEASE} (last: ${s.tourVersion || (s.toured ? 'an older version' : 'never')})`}; theme ${s.theme}`],
    ['Storage mode', lib.mode === 'cloud' ? 'SharePoint - the library is the source of truth' : lib.mode === 'setup' ? 'SharePoint connected - no place to save chosen yet' : lib.mode === 'offline' ? `SharePoint unreachable: ${lib.cloudError}` : lib.mode === 'error' ? `SharePoint problem: ${lib.cloudError}` : spBroken() ? 'SharePoint not usable in this app - recordings stay on this device' : 'Local mode (no connectors bound)'],
    ['Text size', `${s.textSize}% (browser zoom x device scale: ${window.devicePixelRatio.toFixed(2)}; window ${window.innerWidth}x${window.innerHeight} CSS px)`],
    ['Storage location', loc.loc ? `${loc.loc.site} > ${loc.loc.library} (${loc.loc.libraryPath}); ${loc.detail}` : `${loc.status}: ${loc.error || loc.detail}`],
    ['Organisation setup', `${org.status}${org.status === 'configured' ? ` - ${org.detail}; from the ${org.source}` : org.detail ? ` - ${org.detail}` : ''}; you may change it: ${org.admin === null ? 'unknown (tried on save)' : org.admin ? 'yes' : 'no'}`],
    ['Environment variables', `${Object.values(ENV_VARS).join(', ')}; existing: ${org.definitions.join(', ') || 'none found'}; Dataverse tables in this app: definitions ${dv.def ?? 'MISSING'}, values ${dv.val ?? 'MISSING'}, roles ${dv.role ?? 'not added (admin check by trying)'}`],
    ['Deploy preset', presetSite ? `${presetSite} > ${presetLibrary}` : `none (library name to look for: ${presetLibrary})`],
    ['Retention label', retentionLabel() ? `"${retentionLabel()}" - applied after each upload through the SharePoint REST call SetComplianceTag (best effort)` : 'none configured'],
    ['Your folder', userDir() ?? (cloudAvailable ? 'not known yet' : `this browser only: ${scopeName()}`)],
    ['Last sync', lib.lastSync ? `${lib.lastSync} - ${lib.syncDetail}` : lib.syncDetail || 'not yet'],
    ['Write-once guard', `the app can only call: ${[...calledOps].join(', ') || 'nothing yet'}; delete / update / move operations are refused before they reach the connector`],
    ['SharePoint REST (HttpRequest)', restAvailable ? `available - ${restLog.length} call${restLog.length === 1 ? '' : 's'} so far` : 'NOT available: creating a library, retention labels and REST sharing links cannot be used'],
    ['Upload mechanism', uploadMechanism()],
    ['Download mechanism', downloadMechanism()],
    ['Video player source', media.detail],
    ['Background replacement (Testimonial)', (() => { const g = segStore.get(), w = wasmBlocked(); return w ? `not available - ${w}. The Studio frame is used.` : g.state === 'ready' ? `ready (MediaPipe on this device${maskCost() ? `, about ${maskCost()} ms per mask` : ''})` : g.state === 'unavailable' ? `not available - ${g.why}. The Studio frame is used.` : 'WebAssembly allowed; loads when the Testimonial mode is opened' })()],
    ['Last upload check', lastCheckText()],
    ['Settings / audit in SharePoint', cloudAvailable ? `${cloudStateInfo.settings} / ${cloudStateInfo.audit}` : 'n/a (Local mode)'],
    ['Data sources', dataSourceNames.join(', ') || 'none'],
    ['Current user', user.resolved ? `${user.name || '(no name)'}${user.upn ? ` <${user.upn}>` : ''} (from ${user.source})` : 'resolving…'],
    ['User id / local data scope', `${user.id || '-'} / ${scopeName()}`],
    ['Branding', `${fullName()} - source: ${brandSource()}; logo: ${brand.packagedLogo ? `bundled file${logoIsPlaceholder() ? ' (PLACEHOLDER - replace src/brand/logo.svg with the official logo)' : ''}` : 'none (neutral mark)'}`],
    ['Platform', `${isMobile ? 'Mobile (phone / tablet)' : 'Desktop'} · ${navigator.maxTouchPoints > 0 ? 'touch' : 'no touch'} · ${window.innerWidth}×${window.innerHeight}`],
    ['Camera (getUserMedia)', canCamera ? 'available' : 'NOT available - use "Record with device camera" or Import video'],
    ['Microphone (getUserMedia)', canMic ? 'available' : 'NOT available - recordings have no voice'],
    ['Running in an iframe', inIframe ? 'yes (Power Apps host frame)' : 'no (own window)'],
    ['Last recording pipeline', rec.pipeline || 'none yet'],
    ['Secure context', window.isSecureContext ? 'yes' : 'NO - the camera needs HTTPS'],
    ['Recordings', `${lib.items.length} (${lib.items.filter((r) => r.hasLocal).length} with a device copy, ${lib.items.filter((r) => r.status === 'cloud').length} in SharePoint)`],
    ['Browser', navigator.userAgent],
  ]
  const caps: { label: string; ok: boolean | null; text?: string }[] = [
    { label: 'Camera and microphone API (getUserMedia)', ok: !!md?.getUserMedia },
    { label: 'MediaRecorder', ok: typeof MediaRecorder !== 'undefined' },
    { label: 'Microphone permission', ok: mic === 'unknown' || mic === 'prompt' ? null : mic === 'granted', text: mic === 'prompt' ? 'Will ask' : mic },
    { label: 'Frame policy allows microphone', ok: policyAllows('microphone') },
    { label: 'Camera permission', ok: cam === 'unknown' || cam === 'prompt' ? null : cam === 'granted', text: cam === 'prompt' ? 'Will ask' : cam },
    { label: 'Frame policy allows camera', ok: policyAllows('camera') },
    { label: 'Cameras found', ok: dev.cams.length > 0, text: String(dev.cams.length) },
    { label: 'Live captions (Web Speech API)', ok: speechSupported },
    { label: 'Microphones found', ok: dev.mics.length > 0, text: String(dev.mics.length) },
  ]
  const chosen = pickMime()

  const prob = useStore(connectorProblem)
  const manifest = typeof __SCHEMA_MANIFEST__ !== 'undefined' ? __SCHEMA_MANIFEST__ : { files: [], config: 'no build manifest' }
  const sum = spSummary()
  const spLines = [
    `State: ${sum.state}${prob.unusable ? ' (UNUSABLE at run time)' : ''} - ${sum.state === 'generated' ? 'actions came from the generated schema' : sum.state === 'builtin' ? 'connection attached without actions; the app added its own action definitions' : sum.state === 'missing' ? 'no SharePoint data source found in this app' : 'no connectors at all (Local mode)'}`,
    `Data-source names tried: ${sum.candidates.join(', ') || 'none'}; in use: ${sum.active || 'none'}`,
    `Actions in the generated schema: ${sum.generated.join(', ') || 'none'}`,
    `Actions added by the app: ${sum.added.join(', ') || 'none'}`,
    `power.config.json connections: ${sum.connections.map((c) => `${c.api}${c.names.length ? ` (${c.names.join(', ')})` : ''}`).join('; ') || 'none'}`,
    `Schema files bundled: ${sum.schemaFiles.join(', ') || 'none'}`,
    `Build manifest - ${manifest.config}`,
    `Build manifest - generated files at build time (${manifest.files.length}): ${manifest.files.join(', ') || 'NONE (.power and src/generated were empty or absent when the app was built)'}`,
    ...(prob.detail ? [`Last problem: ${prob.detail}`] : []),
  ]
  const copy = async () => {
    const text = [
      '=== Camera Recorder diagnostics ===', new Date().toISOString(), '',
      ...env.map(([k, v]) => `${k}: ${v}`), '',
      '--- Connector operations ---', ...ops.map((o) => `${o.bound ? 'BOUND  ' : 'MISSING'} ${o.key} (${o.connector}${o.required ? ', required' : ''}) ${o.bound ?? ''}`), '',
      '--- SharePoint detection ---', ...spLines, '',
      '--- dataSourcesInfo (raw, as generated) ---', ...(rawSchema.length ? rawSchema.map((d) => `${d.key}: fields [${d.fields.join(', ')}]; ops [${d.ops.join(', ') || 'none'}]`) : ['(no generated schema in this build)']), '',
      '--- Capture ---', ...caps.map((c) => `${c.label}: ${c.text ?? (c.ok === null ? 'unknown' : c.ok ? 'yes' : 'no')}`), '',
      '--- MIME types ---', ...MIME_CANDIDATES.map((m) => `${supported(m) ? 'yes' : 'no '} ${m}${m === chosen ? '  <- used (always through the fixed-size canvas)' : ''}`), '',
      '--- SharePoint REST calls ---', ...restLog, '',
      '--- Operation log ---', ...lines,
    ].join('\n')
    toast((await copyText(text)) ? 'Diagnostics copied to the clipboard' : 'Copy was blocked by the browser', 'ok')
  }
  return (
    <div className="page">
      <div className="row between">
        <p className="lead">Everything needed to see why something does not work. Nothing on this page leaves your browser unless you copy it.</p>
        <div className="row gap6">
          {cloudAvailable && <button className="btn" onClick={() => void refreshLibrary(true)} disabled={lib.syncing}><Icon name="refresh" className={lib.syncing ? 'spin' : ''} />Test SharePoint</button>}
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
          <ul className="checks">{MIME_CANDIDATES.map((m) => <li key={m}><code>{m}</code><span className="row gap6">{m === chosen && <span className="pill">used</span>}<Yes ok={supported(m)} /></span></li>)}</ul>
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
          </span>
        </div>
      </section>

      <section className="card" data-testid="schema-card">
        <div className="card-head">
          <h2><Icon name="code" />Data sources in this app</h2>
          <span className={`badge ${sum.state === 'generated' ? 'st-cloud' : sum.state === 'builtin' ? 'st-local' : sum.state === 'missing' || prob.unusable ? 'st-failed' : 'st-local'}`} data-testid="sp-state">{prob.unusable ? 'unusable' : sum.state}</span>
        </div>
        <ul className="plain-list mono small" data-testid="sp-lines">{spLines.map((l, i) => <li key={i}>{l}</li>)}</ul>
        <div className="table-wrap pad-top">
          <table className="table compact" data-testid="raw-schema">
            <thead><tr><th>Key in dataSourcesInfo</th><th>Fields</th><th>Operations</th></tr></thead>
            <tbody>
              {rawSchema.length === 0 && <tr><td colSpan={3} className="dim">No generated schema in this build.</td></tr>}
              {rawSchema.map((d) => <tr key={d.key}><td className="mono">{d.key}</td><td className="dim mono">{d.fields.join(', ')}</td><td className="dim mono wrap-any">{d.ops.join(', ') || 'none'}</td></tr>)}
            </tbody>
          </table>
        </div>
        <p className="hint pad-top">This is exactly what the deployment generated. "Copy diagnostics" includes it.</p>
      </section>

      {restLog.length > 0 && (
        <section className="card">
          <div className="card-head"><h2><Icon name="site" />SharePoint REST calls</h2><span className="hint">{restLog.length} - only reads, and the few additions on the allow-list</span></div>
          <pre className="log short" tabIndex={0} aria-label="SharePoint REST calls">{restLog.join('\n')}</pre>
        </section>
      )}
      <section className="card">
        <div className="card-head"><h2><Icon name="pulse" />Operation log</h2><span className="hint">{lines.length} lines</span></div>
        <pre className="log" ref={logRef} tabIndex={0} aria-label="Operation log">{lines.length ? lines.join('\n') : 'Nothing logged yet. Connector calls and recorder events appear here.'}</pre>
      </section>
    </div>
  )
}
