import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { QUALITY, type Corner, type Mode, type QualityKey, type Recording } from '../types'
import { downloadBlob, fmtDuration, fmtSize, newId, safeFileName, stamp } from '../lib/format'
import { optionsStore, settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { confirmAsk, go } from '../lib/ui'
import { cloudAvailable } from '../services/cloud'
import { displayUser, libraryStore, saveNewRecording } from '../services/library'
import {
  canCamera, cancelRecording, canScreen, clearRecError, effectiveMode, importVideo, isMobile, clearResult, consentStore, devicesStore, getMicLevel, openStandalone, previewStore, recorderStore,
  refreshDevices, startPreview, startRecording, stopPreview, stopRecording, toggleMic, togglePause, type RecError, type RecResult,
} from '../services/recorder'
import { Icon, type IconName } from '../components/Icon'
import { BlobPlayer, StreamView, Switch } from '../components/common'
import { MetaForm, type MetaValues } from '../components/MetaForm'

const MODES: { key: Mode; label: string; hint: string; icon: IconName }[] = [
  { key: 'both', label: 'Screen + Camera', hint: 'Your screen with a camera bubble', icon: 'pip' },
  { key: 'screen', label: 'Screen', hint: 'A screen, window or tab', icon: 'screen' },
  { key: 'camera', label: 'Camera', hint: 'Just you', icon: 'camera' },
]
const CORNERS: { key: Corner; label: string }[] = [
  { key: 'tl', label: 'Top left' }, { key: 'tr', label: 'Top right' }, { key: 'bl', label: 'Bottom left' }, { key: 'br', label: 'Bottom right' },
]

function MicMeter({ active, muted }: { active: boolean; muted?: boolean }) {
  const bar = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!active) { if (bar.current) bar.current.style.transform = 'scaleX(0)'; return }
    let raf = 0
    let shown = 0
    const loop = () => {
      const lvl = muted ? 0 : getMicLevel()
      shown = lvl > shown ? lvl : shown * 0.88 + lvl * 0.12
      if (bar.current) bar.current.style.transform = `scaleX(${shown.toFixed(3)})`
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [active, muted])
  return (
    <div className={`meter${active && !muted ? '' : ' off'}`} role="img" aria-label={muted ? 'Microphone muted' : active ? 'Microphone level' : 'Microphone level (inactive)'}>
      <Icon name={muted ? 'micOff' : 'mic'} size={15} />
      <div className="meter-track"><div className="meter-bar" ref={bar} /></div>
    </div>
  )
}

function CornerPicker({ value, onChange }: { value: Corner; onChange: (c: Corner) => void }) {
  return (
    <div className="corner-picker" role="radiogroup" aria-label="Camera bubble corner">
      {CORNERS.map((c) => (
        <button key={c.key} type="button" role="radio" aria-checked={value === c.key} aria-label={c.label} title={c.label} className={`corner ${c.key}${value === c.key ? ' on' : ''}`} onClick={() => onChange(c.key)}><span /></button>
      ))}
    </div>
  )
}

/** "Import video" (every platform) and "Record with device camera" (opens the phone's own camera app; works where getUserMedia is blocked). */
function FileButtons({ showCapture, disabledCapture, facing }: { showCapture: boolean; disabledCapture: boolean; facing: 'user' | 'environment' }) {
  const pick = (source: 'import' | 'device camera') => (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (f) void importVideo(f, source)
  }
  return (
    <div className="file-buttons">
      {showCapture && (
        <label className={`btn file-btn${disabledCapture ? ' disabled' : ''}`}>
          <Icon name="camera" />Record with device camera
          <input type="file" accept="video/*" capture={facing} disabled={disabledCapture} onChange={pick('device camera')} />
        </label>
      )}
      <label className="btn file-btn">
        <Icon name="download" className="flip" />Import video
        <input type="file" accept="video/*" onChange={pick('import')} />
      </label>
    </div>
  )
}

function ErrorBox({ err, onDismiss }: { err: RecError; onDismiss?: () => void }) {
  return (
    <div className="alert" role="alert">
      <Icon name="alert" size={20} />
      <div className="alert-body">
        <b>{err.title}</b>
        <p>{err.message}</p>
        <div className="row gap6">
          {err.iframe && <button className="btn sm primary" onClick={openStandalone}><Icon name="external" size={14} />Open in its own window</button>}
          {onDismiss && <button className="btn sm" onClick={onDismiss}>Dismiss</button>}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------- setup
function Setup() {
  const raw = useStore(optionsStore)
  const o = { ...raw, mode: effectiveMode(raw.mode) }
  const s = useStore(settingsStore)
  const rec = useStore(recorderStore)
  const pv = useStore(previewStore)
  const dev = useStore(devicesStore)
  const consent = useStore(consentStore)
  const [previewOn, setPreviewOn] = useState(false)
  const setO = (p: Partial<typeof raw>) => optionsStore.set((x) => ({ ...x, ...p }))

  // Start the preview automatically when the browser already trusts this site with the camera.
  useEffect(() => {
    let live = true
    void refreshDevices()
    void (async () => {
      try {
        const st = await navigator.permissions.query({ name: 'camera' as PermissionName })
        if (live && st.state === 'granted') setPreviewOn(true)
      } catch { /* Permissions API not available for camera */ }
    })()
    return () => { live = false; stopPreview() }
  }, [])
  useEffect(() => {
    if (previewOn) void startPreview()
    else stopPreview()
  }, [previewOn, o.mode, o.cameraId, o.micId, o.micOn, o.facing])
  const modes = MODES.filter((m) => canScreen || m.key === 'camera')
  const captureFallback = isMobile || !canCamera || !!rec.error || !!pv.error

  const usesCam = o.mode !== 'screen'
  const blocked = s.requireConsent && !consent
  const q = QUALITY[o.quality]
  const estMb = (((q.bps + (o.micOn || o.systemAudio ? 128_000 : 0)) / 8) * 60) / 1024 / 1024

  const bubble = (
    <div className={`bubble ${o.corner}`}>
      {pv.stream ? <StreamView stream={pv.stream} mirror /> : <Icon name="camera" size={26} />}
    </div>
  )
  return (
    <div className="studio">
      <div className="studio-main">
        <div className={`stage card${o.mode === 'camera' ? ' cam' : ''}`}>
          {o.mode === 'camera' ? (
            pv.stream ? <StreamView stream={pv.stream} mirror={!isMobile || o.facing === 'user'} className="stage-video" /> : (
              <div className="stage-placeholder">
                <div className="ph-ic"><Icon name="camera" size={34} /></div>
                <h3>{pv.busy ? 'Starting camera…' : 'Camera preview is off'}</h3>
                <p>See yourself before you record. Nothing is recorded or uploaded until you press Record.</p>
                {!previewOn && canCamera && <button className="btn" onClick={() => setPreviewOn(true)}><Icon name="camera" />Turn on preview</button>}
              </div>
            )
          ) : (
            <div className="mock-screen" aria-hidden="true">
              <div className="mock-bar"><i /><i /><i /><b /></div>
              <div className="mock-body"><div className="mock-side" /><div className="mock-content"><span /><span /><span /><span className="short" /></div></div>
              {o.mode === 'both' && bubble}
              <div className="mock-caption">You choose the screen, window or tab after pressing Record</div>
            </div>
          )}
          <div className="stage-tags">
            <span className="pill">{MODES.find((m) => m.key === o.mode)!.label}</span>
            <span className="pill">{q.label} · {q.hint}</span>
            <span className="pill">≈ {estMb.toFixed(0)} MB / min</span>
          </div>
        </div>

        {(rec.error || pv.error) && <ErrorBox err={(rec.error ?? pv.error)!} onDismiss={rec.error ? clearRecError : () => setPreviewOn(false)} />}

        <div className="controls card">
          <div className="controls-left">
            {(previewOn || !canCamera) && <MicMeter active={!!o.micOn && previewOn && !pv.error} />}
            {!previewOn && canCamera && (o.micOn || usesCam) && <button className="link" onClick={() => setPreviewOn(true)}>Test {usesCam ? 'camera & mic' : 'microphone'}</button>}
          </div>
          <button className="rec-btn" onClick={() => void startRecording()} disabled={blocked || rec.phase !== 'idle'} aria-label="Start recording">
            <span className="rec-btn-dot" />
            <span>Start recording</span>
            <kbd>R</kbd>
          </button>
          <div className="controls-right">
            {s.requireConsent ? (
              <label className={`consent${consent ? ' ok' : ''}`}>
                <input type="checkbox" checked={consent} onChange={(e) => consentStore.set(e.target.checked)} />
                <span>Everyone being recorded has been informed and agrees.</span>
              </label>
            ) : <span className="hint">{s.countdown ? 'A 3-2-1 countdown runs before recording starts.' : 'Recording starts immediately.'}</span>}
          </div>
        </div>
        <div className="alt-row">
          <span className="hint">{captureFallback && isMobile ? 'If live recording is blocked in this app, use your device camera - the video comes back here for review.' : 'Already have a video? Bring it into the library.'}</span>
          <FileButtons showCapture={captureFallback} disabledCapture={blocked} facing={o.facing} />
        </div>
      </div>

      <aside className="studio-side card">
        <h2>Recording setup</h2>
        <div className="field">
          <span className="label" id="mode-l">What to record</span>
          <div className="mode-list" role="radiogroup" aria-labelledby="mode-l">
            {modes.map((m) => (
              <button key={m.key} type="button" role="radio" aria-checked={o.mode === m.key} className={`choice${o.mode === m.key ? ' on' : ''}`} onClick={() => setO({ mode: m.key })}>
                <Icon name={m.icon} size={20} /><span><b>{m.label}</b><small>{m.hint}</small></span>
              </button>
            ))}
          </div>
          {!canScreen && <p className="note tight"><Icon name="info" size={15} />{isMobile ? 'Phones and tablets cannot record the screen, so only the camera is available here.' : 'This browser cannot capture the screen, so only the camera is available.'}</p>}
        </div>

        {usesCam && isMobile && (
          <div className="field">
            <span className="label" id="face-l">Camera</span>
            <div className="seg two" role="radiogroup" aria-labelledby="face-l">
              <button type="button" role="radio" aria-checked={o.facing === 'user'} className={o.facing === 'user' ? 'on' : ''} onClick={() => setO({ facing: 'user' })}>Front</button>
              <button type="button" role="radio" aria-checked={o.facing === 'environment'} className={o.facing === 'environment' ? 'on' : ''} onClick={() => setO({ facing: 'environment' })}>Back</button>
            </div>
          </div>
        )}
        {usesCam && !isMobile && (
          <div className="field">
            <label htmlFor="cam">Camera</label>
            <select id="cam" className="input select" value={o.cameraId} onChange={(e) => setO({ cameraId: e.target.value })}>
              <option value="">Default camera</option>
              {dev.cams.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
            </select>
          </div>
        )}
        {o.mode === 'both' && (
          <div className="field inline">
            <span className="label">Camera bubble corner</span>
            <CornerPicker value={o.corner} onChange={(c) => setO({ corner: c })} />
          </div>
        )}

        <div className="field">
          <label htmlFor="mic">Microphone</label>
          <select id="mic" className="input select" value={o.micId} disabled={!o.micOn} onChange={(e) => setO({ micId: e.target.value })}>
            <option value="">Default microphone</option>
            {dev.mics.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}
          </select>
        </div>
        <Switch label="Record microphone" hint="You can mute and unmute while recording." checked={o.micOn} onChange={(v) => setO({ micOn: v })} />
        {canScreen && <Switch label="Record system / tab audio" hint={'Tick "Share audio" in the browser\'s share dialog.'} checked={o.systemAudio} disabled={o.mode === 'camera'} onChange={(v) => setO({ systemAudio: v })} />}

        <div className="field">
          <span className="label" id="q-l">Quality</span>
          <div className="seg three" role="radiogroup" aria-labelledby="q-l">
            {(Object.keys(QUALITY) as QualityKey[]).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={o.quality === k} className={o.quality === k ? 'on' : ''} onClick={() => setO({ quality: k })}>
                <b>{QUALITY[k].label}</b><small>{QUALITY[k].hint}</small>
              </button>
            ))}
          </div>
        </div>

        <div className="field inline">
          <label htmlFor="maxlen">Stop automatically after</label>
          <span className="unit-input"><input id="maxlen" className="input" type="number" min={0} max={240} value={s.maxMinutes} onChange={(e) => settingsStore.set((x) => ({ ...x, maxMinutes: Math.max(0, Math.min(240, Math.round(Number(e.target.value) || 0))) }))} /><span>min</span></span>
        </div>
        <p className="hint">{s.maxMinutes > 0 ? `About ${fmtSize(estMb * s.maxMinutes * 1024 * 1024)} at this quality. ` : 'No limit. '}{cloudAvailable ? `Files over ${s.maxUploadMb} MB stay on this device.` : 'Local mode: recordings stay on this device.'}</p>
        <Switch label="3-2-1 countdown" checked={s.countdown} onChange={(v) => settingsStore.set((x) => ({ ...x, countdown: v }))} />
        {s.watermark && <p className="note"><Icon name="shield" size={15} />Watermark on: "{displayUser().name} · date and time" is burned into the video.</p>}
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------------------- live
function Live() {
  const rec = useStore(recorderStore)
  const o = useStore(optionsStore)
  const s = useStore(settingsStore)
  const recording = rec.phase === 'recording'
  const paused = rec.phase === 'paused'
  const active = recording || paused
  const max = s.maxMinutes * 60_000
  return (
    <div className="studio">
      <div className="studio-main">
        <div className={`stage card live${recording ? ' is-rec' : ''}${rec.mode === 'camera' ? ' cam' : ''}`}>
          {rec.monitor ? <StreamView stream={rec.monitor} className="stage-video contain" mirror={rec.mode === 'camera' && !s.watermark && (!isMobile || o.facing === 'user')} /> : rec.phase === 'stopping' ? null : (
            <div className="stage-placeholder"><div className="spinner" /><h3>{canScreen ? 'Waiting for your camera and screen…' : 'Waiting for your camera…'}</h3><p>Answer the browser prompts to continue.</p></div>
          )}
          {rec.phase === 'countdown' && <div className="countdown" aria-live="assertive"><span key={rec.count}>{rec.count}</span></div>}
          {active && (
            <div className={`rec-pill${paused ? ' paused' : ''}`} role="timer" aria-label="Recording time">
              <span className="rec-dot" />{paused ? 'PAUSED' : 'REC'}<b>{fmtDuration(rec.elapsedMs)}</b>
            </div>
          )}
          {rec.phase === 'stopping' && <div className="countdown small"><div className="spinner" /><p>Preparing your video…</p></div>}
        </div>

        <div className="controls card">
          <div className="controls-left">
            <MicMeter active={rec.hasMic} muted={rec.micMuted} />
            {rec.hasMic && <button className="btn sm" onClick={toggleMic} aria-pressed={rec.micMuted}><Icon name={rec.micMuted ? 'micOff' : 'mic'} size={15} />{rec.micMuted ? 'Unmute' : 'Mute'}</button>}
          </div>
          {active ? (
            <div className="row gap10">
              <button className="btn xl" onClick={togglePause}><Icon name={paused ? 'play' : 'pause'} />{paused ? 'Resume' : 'Pause'}<kbd>P</kbd></button>
              <button className="rec-btn stop" onClick={() => void stopRecording()} aria-label="Stop recording"><Icon name="stop" /><span>Stop</span><kbd>R</kbd></button>
            </div>
          ) : (
            <button className="btn xl" onClick={cancelRecording} disabled={rec.phase === 'stopping'}><Icon name="x" />Cancel</button>
          )}
          <div className="controls-right">
            {max > 0 && active && (
              <div className="limit" aria-label="Time used of the maximum length">
                <div className="limit-track"><div className="limit-bar" style={{ width: `${Math.min(100, (rec.elapsedMs / max) * 100)}%` }} /></div>
                <span className="hint">{fmtDuration(rec.elapsedMs)} / {fmtDuration(max)}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <aside className="studio-side card">
        <h2>{rec.phase === 'countdown' ? 'Get ready' : active ? 'Recording' : 'Starting'}</h2>
        <dl className="facts">
          <div><dt>Mode</dt><dd>{MODES.find((m) => m.key === rec.mode)!.label}</dd></div>
          <div><dt>Quality</dt><dd>{QUALITY[o.quality].label} · {QUALITY[o.quality].hint}</dd></div>
          <div><dt>Microphone</dt><dd>{rec.hasMic ? (rec.micMuted ? 'Muted' : 'On') : 'Off'}</dd></div>
          <div><dt>Saves to</dt><dd>{cloudAvailable ? 'OneDrive + this device' : 'This device'}</dd></div>
        </dl>
        {rec.mode === 'both' && (
          <div className="field inline">
            <span className="label">Move the camera bubble</span>
            <CornerPicker value={o.corner} onChange={(c) => optionsStore.set((x) => ({ ...x, corner: c }))} />
          </div>
        )}
        <ul className="tips">
          <li><Icon name="check" size={14} />{isMobile ? 'Keep this app open and the screen on while recording - phones pause the camera in the background.' : 'You can switch to other tabs and apps - recording continues in the background.'}</li>
          {rec.mode !== 'camera' && <li><Icon name="check" size={14} />"Stop sharing" in the browser bar also ends the recording and keeps it.</li>}
          <li><Icon name="check" size={14} />Feel free to browse the library; the timer stays in the top bar.</li>
        </ul>
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------------------- review
function Review({ result }: { result: RecResult }) {
  const lib = useStore(libraryStore)
  const [meta, setMeta] = useState<MetaValues>(() => ({ title: `Recording ${stamp(new Date(result.createdAt))}`, description: '', tags: [], category: 'Meeting', sharing: settingsStore.get().defaultSharing }))
  const [saving, setSaving] = useState(false)
  const s = settingsStore.get()
  const tooBig = cloudAvailable && result.blob.size > s.maxUploadMb * 1024 * 1024
  const fileName = `${safeFileName(meta.title)}.${result.ext}`

  const save = async () => {
    setSaving(true)
    const rec: Recording = {
      id: newId(), title: meta.title.trim() || `Recording ${stamp(new Date(result.createdAt))}`, description: meta.description.trim(), tags: meta.tags, category: meta.category, sharing: meta.sharing,
      createdAt: result.createdAt, durationMs: result.durationMs, size: result.blob.size, mime: result.mime, ext: result.ext, width: result.width, height: result.height, thumb: result.thumb,
      owner: displayUser(), hasLocal: true, status: 'local',
    }
    try {
      await saveNewRecording(rec, result.blob)
      toast(cloudAvailable && !tooBig ? 'Saved on this device - uploading to OneDrive…' : 'Saved on this device', 'ok')
      clearResult()
      go('library')
    } catch (e) {
      toast(`Could not save to local storage (${String((e as Error)?.message ?? e)}). Use Download so the recording is not lost.`, 'err', { label: 'Download', run: () => downloadBlob(result.blob, fileName) })
    } finally { setSaving(false) }
  }
  const discard = async () => {
    if (await confirmAsk({ title: 'Discard this recording?', message: 'The recording has not been saved. Discarding deletes it permanently.', confirmLabel: 'Discard', danger: true })) clearResult()
  }

  return (
    <div className="studio">
      <div className="studio-main">
        <div className={`stage card review${result.height > result.width ? ' cam' : ''}`}><BlobPlayer blob={result.blob} /></div>
        <div className="controls card">
          <div className="player-meta">
            <span><Icon name="clock" size={14} />{fmtDuration(result.durationMs)}</span>
            <span>{fmtSize(result.blob.size)}</span>
            {result.width > 0 && <span>{result.width}×{result.height}</span>}
            <span>{result.ext.toUpperCase()}</span>
          </div>
          <span className="grow" />
          <button className="btn" onClick={() => downloadBlob(result.blob, fileName)}><Icon name="download" />Download</button>
        </div>
        {tooBig && <p className="note"><Icon name="info" size={15} />This recording is {fmtSize(result.blob.size)} - over the {s.maxUploadMb} MB upload limit. It will be kept on this device only; use Download to move it elsewhere.</p>}
        {lib.storageError && <p className="note err"><Icon name="alert" size={15} />{lib.storageError} Use Download to keep this recording.</p>}
      </div>
      <aside className="studio-side card">
        <h2>Review &amp; save</h2>
        <MetaForm idPrefix="rv" value={meta} onChange={setMeta} />
        <div className="save-row">
          <button className="btn danger-ghost" onClick={discard} disabled={saving}><Icon name="trash" />Discard</button>
          <button className="btn primary xl" onClick={save} disabled={saving} data-autofocus><Icon name={cloudAvailable && !tooBig ? 'cloudUp' : 'check'} />{saving ? 'Saving…' : cloudAvailable && !tooBig ? 'Save to OneDrive' : 'Save'}</button>
        </div>
        <p className="hint">{cloudAvailable ? (s.keepLocal ? 'Uploads to your OneDrive and keeps a copy on this device.' : 'Uploads to your OneDrive; the local copy is removed after a successful upload.') : 'Local mode: saved in this browser on this device.'}</p>
      </aside>
    </div>
  )
}

export function RecordPage() {
  const rec = useStore(recorderStore)
  if (rec.phase === 'review' && rec.result) return <div className="page"><Review key={rec.result.createdAt} result={rec.result} /></div>
  if (rec.phase === 'idle') return <div className="page"><Setup /></div>
  return <div className="page"><Live /></div>
}
