import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent as RPointerEvent } from 'react'
import { QUALITY, type CamFilter, type CamShape, type Corner, type Mode, type QualityKey, type Recording } from '../types'
import { downloadBlob, fmtDuration, fmtSize, newId, safeFileName, stamp } from '../lib/format'
import { optionsStore, settingsStore } from '../lib/settings'
import { useStore } from '../lib/store'
import { toast } from '../lib/toast'
import { watermarkText } from '../lib/brand'
import { clearContext, confirmAsk, contextStore, go } from '../lib/ui'
import { cloudAvailable } from '../services/cloud'
import { displayUser, libraryStore, saveCloudOnly, saveNewRecording, userStore } from '../services/library'
import { cancelPopout, dismissPopout, focusPopout, popoutCommand, popoutStore, startPopout } from '../services/popout'
import { frameStrip, trimVideo, type TrimJob } from '../services/trim'
import {
  addBookmark, annotStore, CAM_FILTERS, laserMove, reverifyResult, canCamera, cancelRecording, canScreen, captionStore, clearRecError, clearStrokes, editBookmark, effectiveMode, importVideo, isMobile, clearResult, consentStore, devicesStore, getMicLevel,
  needsPopout, openStandalone, pictureSize, previewStore, recorderStore, refreshDevices, replaceResult, screenBlockedStore, softFocusSupported, speechSupported, startPreview, startRecording, stopPreview, stopRecording,
  strokeMove, strokeStart, toggleMic, togglePause, undoStroke, type RecError, type RecResult, type Tool,
} from '../services/recorder'
import { Icon, type IconName } from '../components/Icon'
import { BlobPlayer, StreamView, Switch } from '../components/common'
import { celebrate } from '../components/Delight'
import { Teleprompter } from '../components/Teleprompter'
import { MetaForm, type MetaValues } from '../components/MetaForm'
import { SmartSuggest } from '../components/SmartSuggest'
import { RecordFor } from '../components/MeetingPicker'

const MODES: { key: Mode; label: string; hint: string; icon: IconName }[] = [
  { key: 'both', label: 'Screen + Camera', hint: 'Your screen with a camera bubble', icon: 'pip' },
  { key: 'screen', label: 'Screen', hint: 'A screen, window or tab', icon: 'screen' },
  { key: 'camera', label: 'Camera', hint: 'Just you', icon: 'camera' },
]
const CORNERS: { key: Corner; label: string }[] = [
  { key: 'tl', label: 'Top left' }, { key: 'tr', label: 'Top right' }, { key: 'bl', label: 'Bottom left' }, { key: 'br', label: 'Bottom right' },
]

const SHAPES: { key: CamShape; label: string }[] = [{ key: 'circle', label: 'Circle' }, { key: 'rounded', label: 'Rounded' }, { key: 'side', label: 'Side panel' }]
const FILTERS: { key: CamFilter; label: string }[] = [{ key: 'none', label: 'None' }, { key: 'warm', label: 'Warm' }, { key: 'bw', label: 'B&W' }, { key: 'contrast', label: 'Vivid' }]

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
          {err.popout && <button className="btn sm primary" onClick={() => { clearRecError(); startPopout() }}><Icon name="external" size={14} />Record in a pop-out window</button>}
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
  const pop = useStore(popoutStore)
  useStore(screenBlockedStore)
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
  const viaPopout = o.mode !== 'camera' && needsPopout()
  const q = QUALITY[o.quality]
  const estMb = (((q.bps + (o.micOn || o.systemAudio ? 128_000 : 0)) / 8) * 60) / 1024 / 1024

  const bubble = (
    <div className={`bubble ${o.corner} shape-${o.camShape}${o.camBorder ? ' brand-border' : ''}`} style={{ filter: CAM_FILTERS[o.camFilter] }}>
      {pv.stream ? <StreamView stream={pv.stream} mirror /> : <Icon name="camera" size={26} />}
    </div>
  )
  return (
    <div className="studio">
      <div className="studio-main">
        <RecordFor />
        <div className={`stage card${o.mode === 'camera' ? ' cam' : ''}`}>
          {o.mode === 'camera' ? (
            pv.stream ? <div className="stage-fill" style={{ filter: CAM_FILTERS[o.camFilter] }}><StreamView stream={pv.stream} mirror={!isMobile || o.facing === 'user'} className="stage-video" /></div> : (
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
              <div className="mock-caption">{viaPopout ? 'A small pop-out window opens - you choose the screen or window there' : 'You choose the screen, window or tab after pressing Record'}</div>
            </div>
          )}
          <Teleprompter auto={false} />
          <div className="stage-tags">
            <span className="pill">{MODES.find((m) => m.key === o.mode)!.label}</span>
            <span className="pill">{q.label} · {q.hint}</span>
            <span className="pill">≈ {estMb.toFixed(0)} MB / min</span>
          </div>
        </div>

        {(rec.error || pv.error) && <ErrorBox err={(rec.error ?? pv.error)!} onDismiss={rec.error ? clearRecError : () => setPreviewOn(false)} />}
        {(pop.stage === 'blocked' || pop.stage === 'needclick') && (
          <div className="alert" role="alert">
            <Icon name="alert" size={20} />
            <div className="alert-body">
              <b>{pop.stage === 'blocked' ? 'The pop-out window was blocked' : 'One more click needed'}</b>
              <p>{pop.message}</p>
              <div className="row gap6">
                <button className="btn sm primary" onClick={startPopout}><Icon name="external" size={14} />{pop.stage === 'blocked' ? 'Try again' : 'Open capture window'}</button>
                <button className="btn sm" onClick={dismissPopout}>Dismiss</button>
              </div>
            </div>
          </div>
        )}
        {viaPopout && (
          <div className="note popout-note">
            <Icon name="info" size={16} />
            <div>
              <b>Screen recording opens in a pop-out window.</b> Power Apps lets embedded apps use the camera and microphone, but not screen capture - so the screen is recorded in a small window of its own and comes straight back here for review and saving.
              <span className="hint block">If no pop-out can be opened: record with your system tool (Windows: <kbd>Win</kbd>+<kbd>Alt</kbd>+<kbd>R</kbd> or the Snipping Tool; Mac: <kbd>Shift</kbd>+<kbd>Cmd</kbd>+<kbd>5</kbd>) and use <b>Import video</b> below.</span>
            </div>
          </div>
        )}

        <div className="controls card">
          <div className="controls-left">
            {(previewOn || !canCamera) && <MicMeter active={!!o.micOn && previewOn && !pv.error} />}
            {!previewOn && canCamera && (o.micOn || usesCam) && <button className="link" onClick={() => setPreviewOn(true)}>Test {usesCam ? 'camera & mic' : 'microphone'}</button>}
          </div>
          <button className="rec-btn" onClick={() => (viaPopout ? startPopout() : void startRecording())} disabled={blocked || rec.phase !== 'idle'} aria-label={viaPopout ? 'Start screen recording in a pop-out window' : 'Start recording'}>
            <span className="rec-btn-dot" />
            <span>{viaPopout ? 'Start in pop-out window' : 'Start recording'}</span>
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
        <div className="extras" role="group" aria-label="Extras for this recording">
          <span className="extras-l"><Icon name="sparkle" size={15} />Extras</span>
          <button className={`chip-toggle${o.prompter.on ? ' on' : ''}`} aria-pressed={o.prompter.on} onClick={() => setO({ prompter: { ...o.prompter, on: !o.prompter.on } })}><Icon name="script" size={15} />Teleprompter</button>
          <button className={`chip-toggle${o.introCard ? ' on' : ''}`} aria-pressed={o.introCard} onClick={() => setO({ introCard: !o.introCard })}><Icon name="wand" size={15} />Intro card</button>
          <button className={`chip-toggle${o.outroCard ? ' on' : ''}`} aria-pressed={o.outroCard} onClick={() => setO({ outroCard: !o.outroCard })}><Icon name="wand" size={15} />Outro card</button>
          {usesCam && <button className={`chip-toggle${o.camFilter !== 'none' ? ' on' : ''}`} aria-pressed={o.camFilter !== 'none'} onClick={() => setO({ camFilter: FILTERS[(FILTERS.findIndex((f) => f.key === o.camFilter) + 1) % FILTERS.length].key })}><Icon name="camera" size={15} />Filter: {FILTERS.find((f) => f.key === o.camFilter)!.label}</button>}
          <span className="hint">Pen, highlighter and laser pointer appear while you record.</span>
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
          <div className="field">
            <span className="label" id="shape-l">Camera style</span>
            <div className="seg three" role="radiogroup" aria-labelledby="shape-l">
              {SHAPES.map((x) => <button key={x.key} type="button" role="radio" aria-checked={o.camShape === x.key} className={o.camShape === x.key ? 'on' : ''} onClick={() => setO({ camShape: x.key })}><b>{x.label}</b></button>)}
            </div>
          </div>
        )}
        {o.mode === 'both' && o.camShape !== 'side' && (
          <div className="field inline">
            <span className="label">Camera corner</span>
            <CornerPicker value={o.corner} onChange={(c) => setO({ corner: c })} />
          </div>
        )}
        {usesCam && (
          <div className="field">
            <span className="label" id="filter-l">Camera filter</span>
            <div className="seg four" role="radiogroup" aria-labelledby="filter-l">
              {FILTERS.map((x) => <button key={x.key} type="button" role="radio" aria-checked={o.camFilter === x.key} className={o.camFilter === x.key ? 'on' : ''} onClick={() => setO({ camFilter: x.key })}><b>{x.label}</b></button>)}
            </div>
          </div>
        )}
        {o.mode === 'both' && <Switch label="Brand-colour camera border" checked={o.camBorder} onChange={(v) => setO({ camBorder: v })} />}

        <div className="field">
          <label htmlFor="mic">Microphone</label>
          <select id="mic" className="input select" value={o.micId} disabled={!o.micOn} onChange={(e) => setO({ micId: e.target.value })}>
            <option value="">Default microphone</option>
            {dev.mics.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}
          </select>
        </div>
        <Switch label="Record microphone" hint="You can mute and unmute while recording." checked={o.micOn} onChange={(v) => setO({ micOn: v })} />
        {o.micOn && <Switch label="Noise suppression" hint="Filters steady background noise from the microphone." checked={o.noiseSuppression} onChange={(v) => setO({ noiseSuppression: v })} />}
        {o.micOn && <Switch label="Echo cancellation" hint="Turn off only when recording music or with headphones." checked={o.echoCancellation} onChange={(v) => setO({ echoCancellation: v })} />}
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
        {speechSupported && <Switch label="Live captions & transcript" hint="Speech is turned into text by your browser's speech service and saved with the recording." checked={o.captions} disabled={!o.micOn} onChange={(v) => setO({ captions: v })} />}
        {usesCam && softFocusSupported && <Switch label="Soft-focus camera" hint="Blurs the edges of the camera picture so the surroundings are less visible." checked={o.softFocus} onChange={(v) => setO({ softFocus: v })} />}
        <Switch label="3-2-1 countdown" checked={s.countdown} onChange={(v) => settingsStore.set((x) => ({ ...x, countdown: v }))} />

        <h3 className="side-h"><Icon name="wand" size={16} />Title cards</h3>
        <Switch label="Branded intro card" hint="Three seconds with your title, name and date at the start." checked={o.introCard} onChange={(v) => setO({ introCard: v })} />
        <Switch label="Branded outro card" hint="A three-second closing card when you press Stop." checked={o.outroCard} onChange={(v) => setO({ outroCard: v })} />
        {(o.introCard || o.outroCard) && (
          <div className="field">
            <label htmlFor="card-title">Title on the card</label>
            <input id="card-title" className="input" value={o.cardTitle} maxLength={80} placeholder="e.g. Quarterly update" onChange={(e) => setO({ cardTitle: e.target.value })} />
          </div>
        )}

        <h3 className="side-h"><Icon name="script" size={16} />Teleprompter</h3>
        <Switch label="Show a scrolling script" hint="Laid over the picture for you only - it is not recorded." checked={o.prompter.on} onChange={(v) => setO({ prompter: { ...o.prompter, on: v } })} />
        {o.prompter.on && (
          <div className="field">
            <label htmlFor="script">Script</label>
            <textarea id="script" className="input area" rows={5} value={o.prompter.text} maxLength={20000} placeholder="Paste or type what you want to say…" onChange={(e) => setO({ prompter: { ...o.prompter, text: e.target.value } })} />
            <span className="hint">It starts scrolling when the recording starts. Speed, size and mirror mode are on the overlay.{o.mode !== 'camera' ? ' If you share this very window, the script would be visible in it - share another window or screen.' : ''}</span>
          </div>
        )}
        {s.watermark && <p className="note"><Icon name="shield" size={15} />Watermark on: "{watermarkText(displayUser().name)} · date and time" is burned into the video.</p>}
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------------------- live
const COLORS = ['#ff4d67', '#ffd166', '#4ade80', '#38bdf8', '#ffffff']
const TOOLS: { key: Tool; label: string; icon: IconName; title: string }[] = [
  { key: 'pen', label: 'Pen', icon: 'pen', title: 'Pen - draw on the recording' },
  { key: 'highlighter', label: 'Highlighter', icon: 'highlighter', title: 'Highlighter - draw on the recording' },
  { key: 'laser', label: 'Laser pointer', icon: 'laser', title: 'Laser pointer - a glowing trail that fades by itself' },
]

/** Transparent layer over the live picture: pointer positions are mapped to the recorded frame and drawn into the video. */
function DrawLayer({ mirror }: { mirror: boolean }) {
  const a = useStore(annotStore)
  const ref = useRef<HTMLDivElement>(null)
  const down = useRef(false)
  if (a.tool === 'off') return null
  const point = (e: RPointerEvent): [number, number] | null => {
    const el = ref.current
    if (!el) return null
    const r = el.getBoundingClientRect()
    const { w, h } = pictureSize()
    const k = Math.min(r.width / w, r.height / h)
    const pw = w * k, ph = h * k
    let x = (e.clientX - r.left - (r.width - pw) / 2) / pw
    const y = (e.clientY - r.top - (r.height - ph) / 2) / ph
    if (mirror) x = 1 - x
    return [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(1, y))]
  }
  return (
    <div ref={ref} className={`draw-layer tool-${a.tool}`} aria-label="Drawing area"
      onPointerDown={(e) => { const p = point(e); if (!p) return; down.current = true; e.currentTarget.setPointerCapture(e.pointerId); strokeStart(p[0], p[1]) }}
      onPointerMove={(e) => { const p = point(e); if (!p) return; if (a.tool === 'laser') laserMove(p[0], p[1]); else if (down.current) strokeMove(p[0], p[1]) }}
      onPointerUp={() => { down.current = false }} onPointerCancel={() => { down.current = false }} />
  )
}

function DrawTools() {
  const a = useStore(annotStore)
  return (
    <div className="draw-tools" role="toolbar" aria-label="Draw on the recording">
      {TOOLS.map((t) => (
        <button key={t.key} className={`icon-btn${a.tool === t.key ? ' on' : ''}`} aria-pressed={a.tool === t.key} aria-label={t.label} title={t.title}
          onClick={() => annotStore.set((x) => ({ ...x, tool: x.tool === t.key ? 'off' : t.key }))}><Icon name={t.icon} /></button>
      ))}
      {a.tool !== 'off' && a.tool !== 'laser' && COLORS.map((c) => (
        <button key={c} className={`swatch${a.color === c ? ' on' : ''}`} style={{ background: c }} aria-label={`Colour ${c}`} aria-pressed={a.color === c} onClick={() => annotStore.set((x) => ({ ...x, color: c }))} />
      ))}
      {a.count > 0 && <button className="icon-btn" aria-label="Undo last stroke" title="Undo last stroke" onClick={undoStroke}><Icon name="undo" /></button>}
      {a.count > 0 && <button className="btn sm" onClick={clearStrokes}><Icon name="trash" size={14} />Clear</button>}
    </div>
  )
}

function Bookmarks() {
  const rec = useStore(recorderStore)
  return (
    <div className="field">
      <div className="row between"><span className="label">Bookmarks</span><button className="btn sm" onClick={() => addBookmark()}><Icon name="bookmark" size={14} />Add<kbd>B</kbd></button></div>
      {rec.bookmarks.length === 0 ? <p className="hint">Press <kbd>B</kbd> at an important moment. Bookmarks become clickable chapters in the player.</p> : (
        <ul className="bm-list">
          {rec.bookmarks.map((b, i) => (
            <li key={`${b.t}-${i}`}>
              <span className="num">{fmtDuration(b.t)}</span>
              <input className="input sm" value={b.label} placeholder={`Bookmark ${i + 1}`} maxLength={60} aria-label={`Label for bookmark at ${fmtDuration(b.t)}`} autoFocus={i === rec.bookmarks.length - 1 && !isMobile} onChange={(e) => editBookmark(i, e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur() }} />
              <button className="icon-btn sm" aria-label="Remove bookmark" onClick={() => editBookmark(i, null)}><Icon name="x" size={14} /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Live() {
  const rec = useStore(recorderStore)
  const o = useStore(optionsStore)
  const s = useStore(settingsStore)
  const cap = useStore(captionStore)
  const pop = useStore(popoutStore)
  const recording = rec.phase === 'recording'
  const paused = rec.phase === 'paused'
  const active = recording || paused
  const max = s.maxMinutes * 60_000
  const mirror = rec.mode === 'camera' && !s.watermark && (!isMobile || o.facing === 'user')
  const lastLine = cap.interim || cap.lines[cap.lines.length - 1]?.text
  return (
    <div className="studio">
      <div className="studio-main">
        {pop.strategy === 'B' && pop.stage !== 'idle' && (
          <p className="note"><Icon name="external" size={15} /><span>The screen is being captured through the pop-out window - keep it open. <button className="link" onClick={focusPopout}>Bring pop-out to front</button></span></p>
        )}
        <div className={`stage card live${recording ? ' is-rec' : ''}${rec.mode === 'camera' ? ' cam' : ''}`}>
          {rec.monitor ? <StreamView stream={rec.monitor} className="stage-video contain" mirror={mirror} /> : rec.phase === 'stopping' ? null : (
            <div className="stage-placeholder"><div className="spinner" /><h3>{canScreen ? 'Waiting for your camera and screen…' : 'Waiting for your camera…'}</h3><p>Answer the browser prompts to continue.</p></div>
          )}
          {active && rec.hasCanvas && <DrawLayer mirror={mirror} />}
          {rec.phase === 'countdown' && <div className="countdown" aria-live="assertive"><span key={rec.count}>{rec.count}</span></div>}
          {active && (
            <div className={`rec-pill${paused ? ' paused' : ''}`} role="timer" aria-label="Recording time">
              <span className="rec-dot" />{paused ? 'PAUSED' : 'REC'}<b>{fmtDuration(rec.elapsedMs)}</b>
            </div>
          )}
          {active && o.captions && lastLine && <div className="cc-overlay" aria-live="off">{lastLine}</div>}
          {(active || rec.phase === 'countdown') && <Teleprompter auto={recording} />}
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
            {active && rec.hasCanvas ? <DrawTools /> : max > 0 && active && (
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
          {max > 0 && <div><dt>Auto-stop</dt><dd>{fmtDuration(max)}</dd></div>}
          <div><dt>Saves to</dt><dd>{cloudAvailable ? 'OneDrive + this device' : 'This device'}</dd></div>
        </dl>
        {rec.mode === 'both' && o.camShape !== 'side' && (
          <div className="field inline">
            <span className="label">Move the camera</span>
            <CornerPicker value={o.corner} onChange={(c) => optionsStore.set((x) => ({ ...x, corner: c }))} />
          </div>
        )}
        {active && <Bookmarks />}
        {active && o.captions && cap.lines.length > 0 && (
          <div className="field">
            <span className="label">Transcript so far</span>
            <ul className="transcript mini">{cap.lines.slice(-4).map((l, i) => <li key={`${l.t}-${i}`}><span className="num">{fmtDuration(l.t)}</span><span>{l.text}</span></li>)}</ul>
          </div>
        )}
        <ul className="tips">
          <li><Icon name="check" size={14} />{isMobile ? 'Keep this app open and the screen on while recording - phones pause the camera in the background.' : 'You can switch to other tabs and apps - recording continues in the background.'}</li>
          {rec.mode !== 'camera' && <li><Icon name="check" size={14} />"Stop sharing" in the browser bar also ends the recording and keeps it.</li>}
          {rec.hasCanvas && <li><Icon name="check" size={14} />Use the pen, highlighter or laser pointer on the picture - it is recorded.</li>}
          {o.outroCard && <li><Icon name="check" size={14} />Stop adds the three-second outro card first; press Stop again to skip it.</li>}
        </ul>
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------------------- pop-out in progress
function PopoutPane() {
  const pop = useStore(popoutStore)
  const recording = pop.phase === 'recording' || pop.phase === 'paused'
  return (
    <div className="studio single">
      <div className="card popout-pane">
        <div className={`popout-art${recording ? ' is-rec' : ''}`} aria-hidden="true"><Icon name="external" size={40} /></div>
        <h2>{pop.stage === 'opening' ? 'Opening the pop-out window…' : recording ? 'Recording in pop-out window…' : pop.phase === 'stopping' ? 'Finishing the recording…' : 'The pop-out window is ready'}</h2>
        {recording || pop.phase === 'stopping' ? (
          <div className={`rec-pill static${pop.phase === 'paused' ? ' paused' : ''}`} role="timer" aria-label="Recording time"><span className="rec-dot" />{pop.phase === 'paused' ? 'PAUSED' : 'REC'}<b>{fmtDuration(pop.elapsedMs)}</b></div>
        ) : (
          <p className="lead">{pop.stage === 'opening' ? 'If nothing appears, your browser may have blocked it - look for a blocked pop-up icon in the address bar.' : <>Press <b>Start recording</b> in the small window, then pick <b>Entire screen</b> or another window - not the Power Apps tab.</>}</p>
        )}
        <div className="row gap10 center">
          <button className="btn primary xl" onClick={focusPopout}><Icon name="external" />Bring pop-out to front</button>
          {recording && <button className="btn xl" onClick={() => popoutCommand('pause')}><Icon name={pop.phase === 'paused' ? 'play' : 'pause'} />{pop.phase === 'paused' ? 'Resume' : 'Pause'}</button>}
          {recording && <button className="rec-btn stop" onClick={() => popoutCommand('stop')}><Icon name="stop" /><span>Stop</span></button>}
          {!recording && <button className="btn xl" onClick={cancelPopout}><Icon name="x" />Cancel</button>}
        </div>
        <p className="hint">The recording comes back here for review and saving as soon as you stop. Closing the pop-out before stopping discards it.</p>
      </div>
      <Teleprompter auto={pop.phase === 'recording'} block />
    </div>
  )
}

// ---------------------------------------------------------------------------- review
/** Timeline with a frame strip and two handles. Values are milliseconds. */
function TrimBar({ blob, durationMs, start, end, pos, onChange, onSeek }: { blob: Blob; durationMs: number; start: number; end: number; pos: number; onChange: (s: number, e: number) => void; onSeek: (ms: number) => void }) {
  const [frames, setFrames] = useState<string[]>([])
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<'' | 's' | 'e'>('')
  useEffect(() => {
    let live = true
    setFrames([])
    void frameStrip(blob, durationMs, isMobile ? 8 : 14).then((f) => { if (live) setFrames(f) })
    return () => { live = false }
  }, [blob, durationMs])
  const MIN = Math.min(1000, durationMs)
  const at = (clientX: number) => { const r = ref.current!.getBoundingClientRect(); return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * durationMs }
  const move = (which: 's' | 'e', ms: number) => {
    if (which === 's') { const v = Math.max(0, Math.min(ms, end - MIN)); onChange(v, end); onSeek(v) }
    else { const v = Math.min(durationMs, Math.max(ms, start + MIN)); onChange(start, v); onSeek(v) }
  }
  const pct = (ms: number) => `${(ms / Math.max(1, durationMs)) * 100}%`
  const handle = (which: 's' | 'e', value: number, label: string) => (
    <div className={`trim-handle ${which}`} style={{ left: pct(value) }} role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={Math.round(durationMs / 1000)} aria-valuenow={Math.round(value / 1000)} aria-valuetext={fmtDuration(value)}
      onPointerDown={(e) => { e.stopPropagation(); drag.current = which; e.currentTarget.setPointerCapture(e.pointerId) }}
      onPointerMove={(e) => { if (drag.current === which) move(which, at(e.clientX)) }}
      onPointerUp={() => { drag.current = '' }} onPointerCancel={() => { drag.current = '' }}
      onKeyDown={(e) => { const step = e.shiftKey ? 1000 : 100; if (e.key === 'ArrowLeft') { e.preventDefault(); move(which, value - step) } else if (e.key === 'ArrowRight') { e.preventDefault(); move(which, value + step) } }}><i /></div>
  )
  return (
    <div className="trim">
      <div className="trim-track" ref={ref} onPointerDown={(e) => onSeek(Math.max(start, Math.min(end, at(e.clientX))))}>
        <div className="trim-frames" aria-hidden="true">{frames.length ? frames.map((f, i) => <img key={i} src={f} alt="" draggable={false} />) : <div className="skeleton fill" />}</div>
        <div className="trim-shade" style={{ left: 0, width: pct(start) }} />
        <div className="trim-shade" style={{ left: pct(end), right: 0 }} />
        <div className="trim-sel" style={{ left: pct(start), width: pct(end - start) }} />
        <div className="trim-pos" style={{ left: pct(Math.max(0, Math.min(durationMs, pos))) }} />
        {handle('s', start, 'Trim start')}
        {handle('e', end, 'Trim end')}
      </div>
      <div className="trim-labels"><span className="num">{fmtDuration(start)}</span><span className="hint">Drag the handles to cut the start and end</span><span className="num">{fmtDuration(end)}</span></div>
    </div>
  )
}

function Review({ result }: { result: RecResult }) {
  const lib = useStore(libraryStore)
  const user = useStore(userStore)
  const ctx = useStore(contextStore)
  const replyParent = ctx.replyTo ? lib.items.find((x) => x.id === ctx.replyTo) : undefined
  const [meta, setMeta] = useState<MetaValues>(() => {
    const c = contextStore.get(); const p = c.replyTo ? libraryStore.get().items.find((x) => x.id === c.replyTo) : undefined
    return {
      title: p ? `Re: ${p.title}` : c.meeting ? c.meeting.subject : `Recording ${stamp(new Date(result.createdAt))}`, description: c.meeting ? `Recorded for the meeting "${c.meeting.subject}" on ${new Date(c.meeting.start).toLocaleString()}.` : '',
      tags: p ? [...new Set([...p.tags, 'reply'])].slice(0, 12) : c.meeting ? ['meeting'] : [], category: p ? p.category : 'Meeting', sharing: settingsStore.get().defaultSharing, collection: p?.collection ?? '',
    }
  })
  const [marks, setMarks] = useState(result.bookmarks)
  useEffect(() => { setMarks(result.bookmarks) }, [result.bookmarks])
  const [saving, setSaving] = useState(false)
  const [range, setRange] = useState<[number, number]>([0, result.durationMs])
  const [pos, setPos] = useState(0)
  const [trim, setTrim] = useState<{ p: number; job: TrimJob } | null>(null)
  const video = useRef<HTMLVideoElement | null>(null)
  const s = settingsStore.get()
  const tooBig = cloudAvailable && result.blob.size > s.maxUploadMb * 1024 * 1024
  const fileName = `${safeFileName(meta.title)}.${result.ext}`
  const canTrim = result.durationMs >= 2000 && typeof MediaRecorder !== 'undefined' && !result.unverified
  // A file this window could not check is tried again when the window becomes visible (hidden windows defer media loading).
  useEffect(() => {
    if (!result.unverified) return
    const again = () => { if (!document.hidden) void reverifyResult() }
    document.addEventListener('visibilitychange', again)
    const t = window.setTimeout(again, 1200)
    return () => { document.removeEventListener('visibilitychange', again); clearTimeout(t) }
  }, [result.unverified, result.blob])
  const trimmed = range[0] > 50 || range[1] < result.durationMs - 50

  useEffect(() => { setRange([0, result.durationMs]); setPos(0) }, [result.blob, result.durationMs])
  const job = useRef<TrimJob | null>(null)
  useEffect(() => () => { job.current?.cancel() }, [])          // leaving the page stops a running trim
  const seek = (ms: number) => { const v = video.current; if (v) { try { v.currentTime = ms / 1000 } catch { /* not seekable yet */ } } setPos(ms) }

  const applyTrim = async () => {
    video.current?.pause()
    const [a, b] = range
    const j = (job.current = trimVideo(result.blob, a, b, QUALITY[optionsStore.get().quality].bps, (p) => setTrim((t) => (t ? { ...t, p } : t))))
    setTrim({ p: 0, job: j })
    try {
      const t = await j.promise
      replaceResult({
        ...result, ...t, thumb: t.thumb ?? result.thumb,
        bookmarks: result.bookmarks.filter((x) => x.t >= a && x.t <= b).map((x) => ({ ...x, t: x.t - a })),
        transcript: result.transcript.filter((x) => x.t >= a && x.t <= b).map((x) => ({ ...x, t: x.t - a })),
      })
      toast(`Trimmed to ${fmtDuration(t.durationMs)}`, 'ok')
    } catch (e) {
      const msg = String((e as Error)?.message ?? e)
      if (msg !== 'cancelled') toast(`Trimming did not work (${msg}). The original recording is unchanged.`, 'err')
    } finally { job.current = null; setTrim(null) }
  }

  const save = async () => {
    if (!result.blob.size) { toast('This recording is empty (0 bytes) and cannot be saved. Record again.', 'err'); return }
    setSaving(true)
    const rec: Recording = {
      id: newId(), title: meta.title.trim() || `Recording ${stamp(new Date(result.createdAt))}`, description: meta.description.trim(), tags: meta.tags, category: meta.category, sharing: meta.sharing,
      createdAt: result.createdAt, durationMs: result.durationMs, size: result.blob.size, mime: result.mime, ext: result.ext, width: result.width, height: result.height, thumb: result.thumb,
      owner: displayUser(), ownerId: user.id, ownerUpn: user.upn, bookmarks: marks, transcript: result.transcript, collection: meta.collection.trim() || undefined, hasLocal: true, status: 'local',
      replyTo: replyParent?.id, meeting: ctx.meeting?.subject, attendees: ctx.meeting?.attendees.length ? ctx.meeting.attendees : undefined,
    }
    try {
      try { await saveNewRecording(rec, result.blob); toast(cloudAvailable && !tooBig ? 'Saved - uploading to OneDrive…' : 'Saved on this device', 'ok') }
      catch (e) {
        // This browser's local storage is unavailable (private mode, quota): go straight to OneDrive when possible.
        if (!cloudAvailable || tooBig) throw e
        await saveCloudOnly(rec, result.blob)
        toast('Saved to OneDrive (this browser could not keep a local copy).', 'ok')
      }
      celebrate()
      clearContext()
      clearResult()
      go('library')
    } catch (e) {
      toast(`Could not save (${String((e as Error)?.message ?? e)}). Use Download so the recording is not lost.`, 'err', { label: 'Download', run: () => downloadBlob(result.blob, fileName) })
    } finally { setSaving(false) }
  }
  const discard = async () => {
    if (await confirmAsk({ title: 'Discard this recording?', message: 'The recording has not been saved. Discarding deletes it permanently.', confirmLabel: 'Discard', danger: true })) clearResult()
  }

  return (
    <div className="studio">
      <div className="studio-main">
        {result.unverified && (
          <div className="alert warn" role="alert">
            <Icon name="alert" size={20} />
            <div className="alert-body">
              <b>The browser could not check this recording</b>
              <p>{fmtSize(result.blob.size)} were recorded and nothing has been thrown away, but the preview could not confirm that the file plays here. You can save it anyway, or download the raw file and open it in another player (VLC, Edge, Media Player).</p>
              <div className="row gap6">
                <button className="btn sm primary" onClick={save} disabled={saving}><Icon name="check" size={14} />Save anyway</button>
                <button className="btn sm" onClick={() => downloadBlob(result.blob, `${safeFileName(meta.title)} (raw).${result.ext}`)}><Icon name="download" size={14} />Download raw file</button>
                <button className="btn sm" onClick={() => void reverifyResult().then((ok) => toast(ok ? 'The recording plays - verified.' : 'Still not verifiable in this window.', ok ? 'ok' : 'info'))}><Icon name="refresh" size={14} />Check again</button>
              </div>
              {result.detail && <p className="hint">{result.detail}</p>}
            </div>
          </div>
        )}
        <div className={`stage card review${result.height > result.width ? ' cam' : ''}`}>
          <BlobPlayer blob={result.blob} videoRef={video} onTime={(t) => setPos(t * 1000)} />
          {trim && <div className="countdown small"><div className="spinner" /><p>Trimming… {Math.round(trim.p * 100)}%</p><div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(trim.p * 100)}><i style={{ width: `${trim.p * 100}%` }} /></div><button className="btn sm" onClick={() => trim.job.cancel()}>Cancel</button></div>}
        </div>
        {canTrim && (
          <div className="card trim-card">
            <div className="row between">
              <h3><Icon name="scissors" />Trim</h3>
              <div className="row gap6">
                {trimmed && <span className="hint">Keeps {fmtDuration(range[1] - range[0])} of {fmtDuration(result.durationMs)}</span>}
                {trimmed && <button className="btn sm" onClick={() => setRange([0, result.durationMs])} disabled={!!trim}>Reset</button>}
                <button className="btn sm primary" onClick={() => void applyTrim()} disabled={!trimmed || !!trim || saving}><Icon name="scissors" size={14} />Apply trim</button>
              </div>
            </div>
            <TrimBar blob={result.blob} durationMs={result.durationMs} start={range[0]} end={range[1]} pos={pos} onChange={(a, b) => setRange([a, b])} onSeek={seek} />
            <p className="hint">Trimming plays the kept part once and re-encodes it, so it takes about as long as the part you keep.</p>
          </div>
        )}
        <div className="controls card">
          <div className="player-meta">
            <span><Icon name="clock" size={14} />{fmtDuration(result.durationMs)}</span>
            <span>{fmtSize(result.blob.size)}</span>
            {result.width > 0 && <span>{result.width}×{result.height}</span>}
            <span>{result.ext.toUpperCase()}</span>
            {result.bookmarks.length > 0 && <span><Icon name="bookmark" size={14} />{result.bookmarks.length} bookmark{result.bookmarks.length === 1 ? '' : 's'}</span>}
            {result.transcript.length > 0 && <span><Icon name="captions" size={14} />Transcript</span>}
          </div>
          <span className="grow" />
          <button className="btn" onClick={() => downloadBlob(result.blob, fileName)}><Icon name="download" />Download</button>
        </div>
        {tooBig && <p className="note"><Icon name="info" size={15} />This recording is {fmtSize(result.blob.size)} - over the {s.maxUploadMb} MB upload limit. It will be kept on this device only; use Download to move it elsewhere.</p>}
        {lib.storageError && <p className="note err"><Icon name="alert" size={15} />{lib.storageError} Use Download to keep this recording.</p>}
      </div>
      <aside className="studio-side card">
        <h2>Review &amp; save</h2>
        {(replyParent || ctx.meeting) && (
          <p className="note" data-testid="rec-context"><Icon name={replyParent ? 'reply' : 'calendar'} size={15} /><span className="grow">{replyParent ? <>Reply to <b>{replyParent.title}</b></> : <>For the meeting <b>{ctx.meeting!.subject}</b>{ctx.meeting!.attendees.length ? ` - ${ctx.meeting!.attendees.length} attendee${ctx.meeting!.attendees.length === 1 ? '' : 's'} prefilled for sharing` : ''}</>}</span>
            <button className="link" onClick={clearContext}>Remove</button></p>
        )}
        <MetaForm idPrefix="rv" value={meta} onChange={setMeta} />
        <SmartSuggest transcript={result.transcript} durationMs={result.durationMs} title={meta.title} tags={meta.tags} bookmarks={marks}
          onTitle={(t) => setMeta((m) => ({ ...m, title: t }))} onTag={(t) => setMeta((m) => (m.tags.includes(t) ? m : { ...m, tags: [...m.tags, t] }))}
          onChapters={(c) => setMarks((b) => [...b, ...c].sort((x, y) => x.t - y.t))} />
        <div className="save-row">
          <button className="btn danger-ghost" onClick={discard} disabled={saving || !!trim}><Icon name="trash" />Discard</button>
          <button className="btn primary xl" onClick={save} disabled={saving || !!trim} data-autofocus><Icon name={cloudAvailable && !tooBig ? 'cloudUp' : 'check'} />{saving ? 'Saving…' : cloudAvailable && !tooBig ? 'Save to OneDrive' : 'Save'}</button>
        </div>
        <p className="hint">{cloudAvailable ? (s.keepLocal ? 'Uploads to your own OneDrive and keeps a copy on this device.' : 'Uploads to your own OneDrive; the local copy is removed after a successful upload.') : 'Local mode: saved in this browser on this device.'}</p>
      </aside>
    </div>
  )
}

export function RecordPage() {
  const rec = useStore(recorderStore)
  const pop = useStore(popoutStore)
  const busy = pop.stage === 'opening' || pop.stage === 'waiting' || pop.stage === 'recording'
  if (rec.phase === 'review' && rec.result) return <div className="page"><Review key={rec.result.createdAt} result={rec.result} /></div>
  if (busy && (pop.strategy === 'A' || rec.phase === 'idle')) return <div className="page"><PopoutPane /></div>
  if (rec.phase === 'idle' || rec.phase === 'popout') return <div className="page"><Setup /></div>
  return <div className="page"><Live /></div>
}
