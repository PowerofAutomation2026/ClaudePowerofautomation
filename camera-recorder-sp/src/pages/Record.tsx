import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { CATEGORIES, QUALITY, type Category, type QualityKey, type Recording } from '../types'
import { parseRequestInput } from '../lib/dev'
import { copyText, downloadBlob, fmtDuration, fmtSize, newId, safeFileName, stamp } from '../lib/format'
import { shortHash } from '../lib/hash'
import { applyPreset, presetById, PRESETS } from '../lib/presets'
import { optionsStore, settingsStore } from '../lib/settings'
import { openInSharePoint } from '../lib/spUrl'
import { useStore } from '../lib/store'
import { createStore } from '../lib/store'
import { toast } from '../lib/toast'
import { watermarkText } from '../lib/brand'
import { clearContext, confirmAsk, contextStore, go, openCertificate, openRecording, openRequest, openShare } from '../lib/ui'
import { displayUser, libraryStore, saveNewRecording, uploadRecording, userStore } from '../services/library'
import { locationStore, retentionLabel } from '../services/location'
import { cancelPopout, dismissPopout, focusPopout, popoutCommand, popoutStore, startPopout } from '../services/popout'
import { cloudAvailable } from '../services/sp'
import { spBroken, useSpBroken } from '../services/connector'
import { frameStrip, trimVideo, type TrimJob } from '../services/trim'
import {
  addBookmark, cancelRecording, canMic, canScreen, captionStore, clearRecError, clearResult, consentNudge, consentStore, lastNudgeAt, devicesStore, editBookmark, getMicLevel, importVideo, isMobile,
  needsPopout, openStandalone, previewStore, recorderStore, refreshDevices, replaceResult, reverifyResult, screenBlockedStore, speechSupported, startPreview, startRecording, stopPreview, stopRecording,
  toggleMic, togglePause, type RecError, type RecResult,
} from '../services/recorder'
import { Icon } from '../components/Icon'
import { BlobPlayer, Switch } from '../components/common'
import { celebrate } from '../components/Delight'
import { HealthMeter, LiveStage, LiveTools } from '../components/LiveStage'
import { Teleprompter } from '../components/Teleprompter'
import { MetaForm, type MetaValues } from '../components/MetaForm'
import { SmartSuggest } from '../components/SmartSuggest'
import { RecordFor } from '../components/MeetingPicker'

/** The recording that was just saved: the Record page shows its progress and the success card. */
const savedStore = createStore<string | null>(null)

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

/** Today (or tomorrow, when the time has passed) at HH:MM as epoch milliseconds; 0 for an empty value. */
const atTime = (hhmm: string): number => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm)
  if (!m) return 0
  const d = new Date()
  d.setHours(Number(m[1]), Number(m[2]), 0, 0)
  if (d.getTime() < Date.now() + 5000) d.setDate(d.getDate() + 1)
  return d.getTime()
}

/** Phones and tablets cannot share their screen: a friendly explanation instead of a recorder that cannot work. */
function NeedsComputer() {
  const n = useStore(libraryStore).items.length
  return (
    <div className="studio single" data-testid="needs-computer">
      <div className="card needs-computer">
        <div className="nc-art" aria-hidden="true"><Icon name="screen" size={54} /></div>
        <h2>Screen recording needs a computer</h2>
        <p className="lead">{isMobile ? 'Phones and tablets cannot share their screen with a web app.' : 'This browser cannot share the screen.'} Open this app in Microsoft Edge or Chrome on a Windows PC or a Mac to record.</p>
        <p className="lead">Everything else works right here: watch your recordings, share them, add notes and print record certificates.</p>
        <div className="row gap10 center wrap">
          <button className="btn primary xl" onClick={() => go('library')}><Icon name="library" />Open my library{n ? ` (${n})` : ''}</button>
          <button className="btn xl" onClick={() => openRequest(true)}><Icon name="mail" />Ask someone for a recording</button>
        </div>
      </div>
    </div>
  )
}

function RequestBanner() {
  const ctx = useStore(contextStore)
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState('')
  const r = ctx.request
  const use = () => {
    const req = parseRequestInput(code)
    if (!req) { toast('That is not a recording request. Paste the whole link or the code from the request.', 'err'); return }
    contextStore.set((c) => ({ ...c, request: req })); setOpen(false); setCode('')
  }
  if (r) return (
    <div className="card record-for request-banner" data-testid="request-banner">
      <div className="rf-chip"><Icon name="mail" size={16} /><span className="grow">{r.from ? <><b>{r.from}</b> asked you for a recording: </> : 'Requested recording: '}<b>{r.title}</b>{r.note ? ` - ${r.note}` : ''}<small className="hint block">The title{r.tags.length ? ' and tags are' : ' is'} filled in for you when you save.</small></span>
        <button className="link" onClick={() => contextStore.set((c) => ({ ...c, request: null }))}>Remove</button></div>
    </div>
  )
  return open ? (
    <div className="card record-for"><div className="row gap6"><input className="input" value={code} autoFocus placeholder="Paste the request link or code" aria-label="Request link or code" onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') use() }} />
      <button className="btn primary" onClick={use}>Use</button><button className="btn" onClick={() => setOpen(false)}>Cancel</button></div></div>
  ) : <button className="link request-link" data-testid="have-request" onClick={() => setOpen(true)}>Somebody asked you for a recording? Paste the request</button>
}

// ---------------------------------------------------------------------------- setup
function Setup() {
  const o = useStore(optionsStore)
  const s = useStore(settingsStore)
  const rec = useStore(recorderStore)
  const pv = useStore(previewStore)
  const dev = useStore(devicesStore)
  const consent = useStore(consentStore)
  const pop = useStore(popoutStore)
  const loc = useStore(locationStore)
  useStore(screenBlockedStore)
  const [testMic, setTestMic] = useState(false)
  const [when, setWhen] = useState('')
  const setO = (p: Partial<typeof o>) => optionsStore.set((x) => ({ ...x, ...p, preset: 'preset' in p ? p.preset! : '' }))

  useEffect(() => { void refreshDevices(); return () => stopPreview() }, [])
  useEffect(() => { if (testMic && o.micOn) void startPreview(); else stopPreview() }, [testMic, o.micId, o.micOn])

  const blocked = s.requireConsent && !consent
  const spBroken = useSpBroken()
  // Start never looks disabled because of the consent box: pressing it without the tick points at the box instead.
  const nudge = useStore(consentNudge)
  const [nudged, setNudged] = useState(0)
  const consentRef = useRef<HTMLLabelElement>(null)
  const seenNudge = useRef(nudge)
  useEffect(() => {
    // Only a NEW attempt nudges - except right after the R shortcut brought the user to this page.
    if (nudge === seenNudge.current && Date.now() - lastNudgeAt() > 600) return
    seenNudge.current = nudge
    if (!nudge) return
    setNudged(nudge)
    consentRef.current?.scrollIntoView({ block: 'nearest' })
    consentRef.current?.querySelector('input')?.focus({ preventScroll: true })
  }, [nudge])
  const showNudge = blocked && nudged > 0
  const viaPopout = needsPopout()
  const q = QUALITY[o.quality]
  const estMb = (((q.bps + (o.micOn || o.systemAudio ? 128_000 : 0)) / 8) * 60) / 1024 / 1024
  const startAt = atTime(when)
  const start = () => (viaPopout ? startPopout(startAt) : void startRecording({ startAt: startAt || undefined }))
  const pickFile = (e: ChangeEvent<HTMLInputElement>) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void importVideo(f) }
  const preset = presetById(o.preset)

  return (
    <div className="studio">
      <div className="studio-main">
        <RequestBanner />
        <div className="stage card">
          <div className="mock-screen" aria-hidden="true">
            <div className="mock-bar"><i /><i /><i /><b /></div>
            <div className="mock-body"><div className="mock-side" /><div className="mock-content"><span /><span /><span /><span className="short" /></div></div>
            {o.region && <div className="mock-region" />}
            <div className="mock-caption">{viaPopout ? 'A small pop-out window opens - you choose the screen or window there' : 'You choose the screen, window or tab after pressing Record'}</div>
          </div>
          <Teleprompter auto={false} />
          <div className="stage-tags">
            <span className="pill">{preset ? preset.label : 'Screen'}</span>
            <span className="pill">{q.label} · {q.hint}</span>
            <span className="pill">≈ {estMb.toFixed(0)} MB / min</span>
            {o.region && <span className="pill">Area tool ready</span>}
            {startAt > 0 && <span className="pill">Starts {new Date(startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
          </div>
        </div>

        {(rec.error || pv.error) && <ErrorBox err={(rec.error ?? pv.error)!} onDismiss={rec.error ? clearRecError : () => setTestMic(false)} />}
        {(pop.stage === 'blocked' || pop.stage === 'needclick') && (
          <div className="alert" role="alert">
            <Icon name="alert" size={20} />
            <div className="alert-body">
              <b>{pop.stage === 'blocked' ? 'The pop-out window was blocked' : 'One more click needed'}</b>
              <p>{pop.message}</p>
              <div className="row gap6">
                <button className="btn sm primary" onClick={() => startPopout(startAt)}><Icon name="external" size={14} />{pop.stage === 'blocked' ? 'Try again' : 'Open capture window'}</button>
                <button className="btn sm" onClick={dismissPopout}>Dismiss</button>
              </div>
            </div>
          </div>
        )}
        {viaPopout && (
          <div className="note popout-note">
            <Icon name="info" size={16} />
            <div><b>Screen recording opens in a pop-out window.</b> Power Apps does not let embedded apps capture the screen, so the screen is recorded in a small window of its own and comes straight back here for saving. The live tools (area, zoom, spotlight, pen) are in that window.</div>
          </div>
        )}

        <div className="controls card">
          <div className="controls-left">
            {testMic && o.micOn ? <MicMeter active={pv.live} /> : o.micOn && canMic && <button className="link" onClick={() => setTestMic(true)}>Test microphone</button>}
          </div>
          <button className="rec-btn" onClick={start} disabled={rec.phase !== 'idle'} aria-describedby={blocked ? 'consent-help' : undefined} data-needs-consent={blocked ? '1' : undefined} data-testid="start-rec" aria-label={viaPopout ? 'Start screen recording in a pop-out window' : 'Start recording'}>
            <span className="rec-btn-dot" />
            <span>{startAt ? `Share now, start at ${when}` : viaPopout ? 'Start in pop-out window' : 'Start recording'}</span>
            <kbd>R</kbd>
          </button>
          <div className="controls-right">
            {s.requireConsent ? (
              <label key={showNudge ? nudged : 0} ref={consentRef} className={`consent${consent ? ' ok' : ''}${showNudge ? ' nudge' : ''}`} data-testid="consent">
                <input type="checkbox" checked={consent} onChange={(e) => consentStore.set(e.target.checked)} data-testid="consent-box" />
                <span>Everyone being recorded has been informed and agrees.{showNudge && <b className="consent-hint" role="alert" data-testid="consent-hint">Tick this box to start</b>}</span>
              </label>
            ) : <span className="hint">{s.countdown ? 'A 3-2-1 countdown runs before recording starts.' : 'Recording starts immediately.'}</span>}
          </div>
        </div>
        {blocked && <p className={`hint center-text consent-help${showNudge ? ' on' : ''}`} id="consent-help" data-testid="consent-help"><Icon name="info" size={14} /> To start, first tick <b>Everyone being recorded has been informed and agrees</b>. (This check can be turned off in Settings.)</p>}
        <p className="hint center-text">{spBroken ? 'SharePoint is not usable in this app yet (see the notice at the top): recordings are kept in this browser on this device until it is fixed.' : cloudAvailable ? (loc.loc ? <>Saves to SharePoint: <b>{loc.loc.siteTitle || loc.loc.site}</b> › {loc.loc.library}</> : 'Choose where recordings are saved before you save the first one.') : 'Local mode: recordings stay in this browser on this device.'} Area, zoom, spotlight, pen and laser appear while you record.</p>
      </div>

      <aside className="studio-side card">
        <h2>Recording setup</h2>
        <div className="field">
          <label htmlFor="mic">Microphone</label>
          <select id="mic" className="input select" value={o.micId} disabled={!o.micOn} onChange={(e) => setO({ micId: e.target.value })}>
            <option value="">Default microphone</option>
            {dev.mics.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>)}
          </select>
        </div>
        <Switch label="Record my voice" hint="You can mute and unmute while recording." checked={o.micOn} onChange={(v) => setO({ micOn: v })} />
        <Switch label="Record computer sound" hint={'Tick "Share audio" in the browser\'s share dialog.'} checked={o.systemAudio} onChange={(v) => setO({ systemAudio: v })} />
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

        <details className="more" data-testid="setup-more">
          <summary><Icon name="settings" size={15} />More options</summary>
          <div className="field">
            <span className="label">Presets</span>
            <div className="preset-row stacked" role="radiogroup" aria-label="Recording presets">
              {PRESETS.map((p) => (
                <button key={p.id} type="button" role="radio" aria-checked={o.preset === p.id} data-testid={`preset-${p.id}`} className={`preset card${o.preset === p.id ? ' on' : ''}`} onClick={() => applyPreset(o.preset === p.id ? '' : p.id)}>
                  <span className="preset-ic"><Icon name={p.icon} size={18} /></span><span><b>{p.label}</b><small>{p.hint}</small></span>
                </button>
              ))}
            </div>
          </div>
          <Switch label="Have the area tool ready" hint="Recording always starts with the whole screen. While it runs, drag a rectangle on the picture to record only that part." checked={o.region} onChange={(v) => setO({ region: v })} />
          <RecordFor />
          <div className="field inline">
            <label htmlFor="when">Scheduled start</label>
            <span className="row gap6"><input id="when" className="input" type="time" value={when} onChange={(e) => setWhen(e.target.value)} />{when && <button className="link" onClick={() => setWhen('')}>Clear</button>}</span>
          </div>
          <p className="hint">Share the screen now; the recording begins by itself at that time. Keep the app open.</p>
          <div className="field inline">
            <label htmlFor="maxlen">Stop automatically after</label>
            <span className="unit-input"><input id="maxlen" className="input" type="number" min={0} max={240} value={s.maxMinutes} onChange={(e) => settingsStore.set((x) => ({ ...x, maxMinutes: Math.max(0, Math.min(240, Math.round(Number(e.target.value) || 0))) }))} /><span>min</span></span>
          </div>
          <p className="hint">{s.maxMinutes > 0 ? `About ${fmtSize(estMb * s.maxMinutes * 1024 * 1024)} at this quality. ` : 'No limit. '}{cloudAvailable ? `Files over ${s.maxUploadMb} MB stay on this device.` : ''}</p>
          <Switch label="Pause while nobody speaks" hint="Pauses after four seconds of silence and resumes with your voice." checked={o.autoPause} disabled={!o.micOn} onChange={(v) => setO({ autoPause: v })} />
          {speechSupported && <Switch label="Live captions & transcript" hint="Speech is turned into text by your browser's speech service and saved with the recording." checked={o.captions} disabled={!o.micOn} onChange={(v) => setO({ captions: v })} />}
          {o.micOn && <Switch label="Noise suppression" checked={o.noiseSuppression} onChange={(v) => setO({ noiseSuppression: v })} />}
          {o.micOn && <Switch label="Echo cancellation" hint="Turn off only with headphones." checked={o.echoCancellation} onChange={(v) => setO({ echoCancellation: v })} />}
          <Switch label="3-2-1 countdown" checked={s.countdown} onChange={(v) => settingsStore.set((x) => ({ ...x, countdown: v }))} />
          <Switch label="Branded intro card" hint="Three seconds with your title, name and date at the start." checked={o.introCard} onChange={(v) => setO({ introCard: v })} />
          <Switch label="Branded outro card" hint="A three-second closing card when you press Stop." checked={o.outroCard} onChange={(v) => setO({ outroCard: v })} />
          {(o.introCard || o.outroCard) && (
            <div className="field">
              <label htmlFor="card-title">Title on the card</label>
              <input id="card-title" className="input" value={o.cardTitle} maxLength={80} placeholder="e.g. Quarterly update" onChange={(e) => setO({ cardTitle: e.target.value })} />
            </div>
          )}
          <Switch label="Teleprompter" hint="A scrolling script for you only - it is not recorded." checked={o.prompter.on} onChange={(v) => setO({ prompter: { ...o.prompter, on: v } })} />
          {o.prompter.on && (
            <div className="field">
              <label htmlFor="script">Script</label>
              <textarea id="script" className="input area" rows={5} value={o.prompter.text} maxLength={20000} placeholder="Paste or type what you want to say…" onChange={(e) => setO({ prompter: { ...o.prompter, text: e.target.value } })} />
              <span className="hint">If you share this very window, the script would be visible in it - share another window or screen.</span>
            </div>
          )}
          <label className="btn file-btn sm"><Icon name="upload" size={15} />Import a file instead<input type="file" accept="video/*" onChange={pickFile} /></label>
          <p className="hint">Only needed when no pop-out window can be opened: record with the system tool (Windows: Win+Alt+R) and bring the file in here.</p>
        </details>
        {s.watermark && <p className="note"><Icon name="shield" size={15} />Watermark on: "{watermarkText(displayUser().name)} · date and time" is burned into the video.</p>}
      </aside>
    </div>
  )
}

// ---------------------------------------------------------------------------- live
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
              <input className="input sm" value={b.label} placeholder={`Bookmark ${i + 1}`} maxLength={60} aria-label={`Label for bookmark at ${fmtDuration(b.t)}`} onChange={(e) => editBookmark(i, e.target.value)}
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
  return (
    <div className="studio">
      <div className="studio-main">
        {pop.strategy === 'B' && pop.stage !== 'idle' && (
          <p className="note"><Icon name="external" size={15} /><span>The screen is being captured through the pop-out window - keep it open. <button className="link" onClick={focusPopout}>Bring pop-out to front</button></span></p>
        )}
        <LiveStage waitText="Pick a screen, window or tab in the browser dialog.">
          {(active || rec.phase === 'countdown') && <Teleprompter auto={recording} />}
        </LiveStage>
        <LiveTools />
        <div className="controls card">
          <div className="controls-left">
            <MicMeter active={rec.hasMic} muted={rec.micMuted} />
            {rec.hasMic && <button className="btn sm" onClick={toggleMic} aria-pressed={rec.micMuted}><Icon name={rec.micMuted ? 'micOff' : 'mic'} size={15} />{rec.micMuted ? 'Unmute' : 'Mute'}</button>}
          </div>
          {active ? (
            <div className="row gap10">
              <button className="btn xl" onClick={() => togglePause()}><Icon name={paused ? 'play' : 'pause'} />{paused ? 'Resume' : 'Pause'}<kbd>P</kbd></button>
              <button className="rec-btn stop" onClick={() => void stopRecording()} data-testid="stop-rec" aria-label="Stop recording"><Icon name="stop" /><span>Stop</span><kbd>R</kbd></button>
            </div>
          ) : (
            <button className="btn xl" onClick={cancelRecording} disabled={rec.phase === 'stopping'}><Icon name="x" />Cancel</button>
          )}
          <div className="controls-right">
            {active && <HealthMeter />}
          </div>
        </div>
      </div>

      <aside className="studio-side card">
        <h2>{rec.phase === 'countdown' ? 'Get ready' : rec.phase === 'region' ? 'Choose the area' : rec.phase === 'armed' ? 'Waiting for the start time' : active ? 'Recording' : 'Starting'}</h2>
        <dl className="facts">
          <div><dt>Quality</dt><dd>{QUALITY[o.quality].label} · {QUALITY[o.quality].hint}</dd></div>
          <div><dt>Microphone</dt><dd>{rec.hasMic ? (rec.micMuted ? 'Muted' : 'On') : 'Off'}</dd></div>
          {max > 0 && <div><dt>Auto-stop</dt><dd>{fmtDuration(rec.elapsedMs)} / {fmtDuration(max)}</dd></div>}
          {o.autoPause && rec.hasMic && <div><dt>Silence</dt><dd>{rec.autoPaused ? 'Paused - speak to resume' : 'Pauses after 4 s'}</dd></div>}
          <div><dt>Saves to</dt><dd>{cloudAvailable ? 'SharePoint' : 'This device'}</dd></div>
        </dl>
        {active && <Bookmarks />}
        {active && o.captions && cap.lines.length > 0 && (
          <div className="field">
            <span className="label">Transcript so far</span>
            <ul className="transcript mini">{cap.lines.slice(-4).map((l, i) => <li key={`${l.t}-${i}`}><span className="num">{fmtDuration(l.t)}</span><span>{l.text}</span></li>)}</ul>
          </div>
        )}
        <ul className="tips">
          <li><Icon name="check" size={14} />You can switch to other tabs and apps - recording continues in the background.</li>
          <li><Icon name="check" size={14} />"Stop sharing" in the browser bar also ends the recording and keeps it.</li>
          <li><Icon name="check" size={14} />Area, zoom, spotlight, pen and laser act on the picture - what you see here is what is recorded.</li>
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
        <h2>{pop.stage === 'opening' ? 'Opening the pop-out window…' : recording ? 'Recording in pop-out window…' : pop.phase === 'stopping' ? 'Finishing the recording…' : pop.phase === 'region' ? 'Choose the area in the pop-out window' : pop.phase === 'armed' ? 'Waiting for the start time…' : 'The pop-out window is ready'}</h2>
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
        <p className="hint">The recording comes back here for saving as soon as you stop. Area, zoom, spotlight and the pen are in the pop-out window.</p>
      </div>
      <Teleprompter auto={pop.phase === 'recording'} block />
    </div>
  )
}

// ---------------------------------------------------------------------------- review: ONE screen
/** Timeline with a frame strip and two handles. Values are milliseconds. */
function TrimBar({ blob, durationMs, start, end, pos, onChange, onSeek }: { blob: Blob; durationMs: number; start: number; end: number; pos: number; onChange: (s: number, e: number) => void; onSeek: (ms: number) => void }) {
  const [frames, setFrames] = useState<string[]>([])
  const ref = useRef<HTMLDivElement>(null)
  const drag = useRef<'' | 's' | 'e'>('')
  useEffect(() => {
    let live = true
    setFrames([])
    void frameStrip(blob, durationMs, 12).then((f) => { if (live) setFrames(f) })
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
  const loc = useStore(locationStore)
  const replyParent = ctx.replyTo ? lib.items.find((x) => x.id === ctx.replyTo) : undefined
  const [meta, setMeta] = useState<MetaValues>(() => {
    const c = contextStore.get(); const p = c.replyTo ? libraryStore.get().items.find((x) => x.id === c.replyTo) : undefined
    const preset = presetById(optionsStore.get().preset)
    const when = stamp(new Date(result.createdAt))
    const cat = c.request?.category && (CATEGORIES as string[]).includes(c.request.category) ? (c.request.category as Category) : undefined
    return {
      title: c.request ? c.request.title : p ? `Re: ${p.title}` : c.meeting ? c.meeting.subject : `${preset ? preset.title : 'Recording'} ${when}`,
      description: c.request?.note ? `Requested${c.request.from ? ` by ${c.request.from}` : ''}: ${c.request.note}` : c.meeting ? `Recorded for the meeting "${c.meeting.subject}" on ${new Date(c.meeting.start).toLocaleString()}.` : '',
      tags: [...new Set([...(c.request?.tags ?? []), ...(p ? [...p.tags, 'reply'] : []), ...(c.meeting ? ['meeting'] : []), ...(preset?.tags ?? [])])].slice(0, 12),
      category: cat ?? (p ? p.category : preset?.category ?? (c.meeting ? 'Meeting' : 'Other')), collection: p?.collection ?? '',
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
  const toCloud = cloudAvailable && !!loc.loc
  const tooBig = toCloud && result.blob.size > s.maxUploadMb * 1024 * 1024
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
      if (msg !== 'cancelled') toast(`Trimming did not work (${msg}). The recording is unchanged.`, 'err')
    } finally { job.current = null; setTrim(null) }
  }
  /** The picture that is on the player right now becomes the thumbnail (only possible before saving). */
  const frameAsThumb = () => {
    const v = video.current
    if (!v || !v.videoWidth) { toast('Play or seek the video to the picture you want first.', 'info'); return }
    try {
      const c = document.createElement('canvas')
      c.width = 320; c.height = Math.max(1, Math.round((320 * v.videoHeight) / v.videoWidth))
      c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
      replaceResult({ ...result, thumb: c.toDataURL('image/jpeg', 0.72) })
      toast('This picture is the thumbnail now.', 'ok')
    } catch { toast('That picture could not be used.', 'err') }
  }

  const save = async () => {
    if (!result.blob.size) { toast('This recording is empty (0 bytes) and cannot be saved. Record again.', 'err'); return }
    if (!(await confirmAsk({ title: 'Save as a permanent record?', message: "After saving, this recording becomes a permanent record and can't be changed or deleted from the app. Check the title and trim it first if you need to.", confirmLabel: toCloud && !tooBig ? 'Save to SharePoint' : 'Save permanently' }))) return
    setSaving(true)
    const rec: Recording = {
      id: newId(), title: meta.title.trim() || `Recording ${stamp(new Date(result.createdAt))}`, description: meta.description.trim(), tags: meta.tags, category: meta.category,
      createdAt: result.createdAt, durationMs: result.durationMs, size: result.blob.size, mime: result.mime, ext: result.ext, width: result.width, height: result.height, thumb: result.thumb, sha256: '',
      owner: displayUser(), ownerId: user.id, ownerUpn: user.upn, bookmarks: marks, transcript: result.transcript, collection: meta.collection.trim() || undefined, hasLocal: true, status: 'local',
      replyTo: replyParent?.id, meeting: ctx.meeting?.subject, attendees: ctx.meeting?.attendees.length ? ctx.meeting.attendees : undefined,
      preset: optionsStore.get().preset || undefined, requestedBy: ctx.request?.from || undefined, consent: s.requireConsent ? true : undefined,
    }
    try {
      try { await saveNewRecording(rec, result.blob) }
      catch (e) {
        // This browser's own storage is unavailable (private mode, quota): go straight to SharePoint when possible.
        if (!toCloud || tooBig) throw e
        savedStore.set(rec.id)
        await saveNewRecording(rec, result.blob, { memoryOnly: true })
      }
      savedStore.set(rec.id)
      celebrate()
      clearContext()
      clearResult()
    } catch (e) {
      savedStore.set(null)
      toast(`Could not save (${String((e as Error)?.message ?? e)}). Use Download so the recording is not lost.`, 'err', { label: 'Download', run: () => downloadBlob(result.blob, fileName) })
    } finally { setSaving(false) }
  }
  const discard = async () => {
    if (await confirmAsk({ title: 'Discard this recording?', message: 'It has not been saved yet. Discarding throws this take away.', confirmLabel: 'Discard', danger: true })) clearResult()
  }

  return (
    <div className="studio review-one">
      <div className="studio-main">
        {result.unverified && (
          <div className="alert warn" role="alert">
            <Icon name="alert" size={20} />
            <div className="alert-body">
              <b>The browser could not check this recording</b>
              <p>{fmtSize(result.blob.size)} were recorded and nothing has been thrown away, but the preview could not confirm that the file plays here. You can save it anyway, or download the raw file and open it in another player.</p>
              <div className="row gap6 wrap">
                <button className="btn sm primary" onClick={() => void save()} disabled={saving || !!trim} data-testid="save-anyway"><Icon name="cloudUp" size={14} />Save anyway</button>
                <button className="btn sm" data-testid="download-raw" onClick={() => downloadBlob(result.blob, `${safeFileName(meta.title)} (raw).${result.ext}`)}><Icon name="download" size={14} />Download raw file</button>
                <button className="btn sm" onClick={() => void reverifyResult().then((ok) => toast(ok ? 'The recording plays - verified.' : 'Still not verifiable in this window.', ok ? 'ok' : 'info'))}><Icon name="refresh" size={14} />Check again</button>
              </div>
              {result.detail && <p className="hint">{result.detail}</p>}
            </div>
          </div>
        )}
        <div className="stage card review">
          <BlobPlayer blob={result.blob} videoRef={video} onTime={(t) => setPos(t * 1000)} />
          {trim && <div className="countdown small"><div className="spinner" /><p>Trimming… {Math.round(trim.p * 100)}%</p><div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(trim.p * 100)}><i style={{ width: `${trim.p * 100}%` }} /></div><button className="btn sm" onClick={() => trim.job.cancel()}>Cancel</button></div>}
        </div>
        <div className="player-meta center">
          <span><Icon name="clock" size={14} />{fmtDuration(result.durationMs)}</span>
          <span>{fmtSize(result.blob.size)}</span>
          {result.width > 0 && <span>{result.width}×{result.height}</span>}
          {result.bookmarks.length > 0 && <span><Icon name="bookmark" size={14} />{result.bookmarks.length} bookmark{result.bookmarks.length === 1 ? '' : 's'}</span>}
          {result.transcript.length > 0 && <span><Icon name="captions" size={14} />Transcript</span>}
        </div>
        {lib.storageError && <p className="note err"><Icon name="alert" size={15} />{lib.storageError}</p>}
      </div>
      <aside className="studio-side card save-card" data-testid="save-card">
        <h2>Save your recording</h2>
        {(replyParent || ctx.meeting || ctx.request) && (
          <p className="note" data-testid="rec-context"><Icon name={ctx.request ? 'mail' : replyParent ? 'reply' : 'calendar'} size={15} /><span className="grow">{ctx.request ? <>Requested{ctx.request.from ? <> by <b>{ctx.request.from}</b></> : ''}</> : replyParent ? <>Reply to <b>{replyParent.title}</b></> : <>For the meeting <b>{ctx.meeting!.subject}</b></>}</span>
            <button className="link" onClick={clearContext}>Remove</button></p>
        )}
        <MetaForm idPrefix="rv" part="basic" value={meta} onChange={setMeta} />
        <button className="btn primary save-big" onClick={() => void save()} disabled={saving || !!trim} data-autofocus data-testid="save-btn">
          <Icon name={toCloud && !tooBig ? 'cloudUp' : 'check'} size={22} />{saving ? 'Saving…' : toCloud && !tooBig ? 'Save to SharePoint' : 'Save'}
        </button>
        <p className="permanent" data-testid="permanent-note"><Icon name="lock" size={15} /><span>After saving, this recording becomes a permanent record and can't be changed or deleted from the app.</span></p>
        <p className="hint">{toCloud ? (tooBig ? `This recording is ${fmtSize(result.blob.size)} - over the ${s.maxUploadMb} MB limit, so it stays on this device.` : <>Goes to <b>{loc.loc!.siteTitle || 'SharePoint'}</b> › {loc.loc!.library}, in your own folder.</>) : cloudAvailable ? 'You will be asked where to save first.' : spBroken() ? 'SharePoint is not usable in this app yet: saved in this browser on this device.' : 'Local mode: saved in this browser on this device.'}</p>

        <details className="more" data-testid="review-more">
          <summary><Icon name="settings" size={15} />More options</summary>
          <MetaForm idPrefix="rv2" part="more" value={meta} onChange={setMeta} />
          <SmartSuggest transcript={result.transcript} durationMs={result.durationMs} title={meta.title} tags={meta.tags} bookmarks={marks}
            onTitle={(t) => setMeta((m) => ({ ...m, title: t }))} onTag={(t) => setMeta((m) => (m.tags.includes(t) ? m : { ...m, tags: [...m.tags, t] }))}
            onChapters={(c) => setMarks((b) => [...b, ...c].sort((x, y) => x.t - y.t))} />
          {canTrim && (
            <div className="trim-card">
              <div className="row between">
                <h3><Icon name="scissors" />Trim</h3>
                <div className="row gap6">
                  {trimmed && <button className="btn sm" onClick={() => setRange([0, result.durationMs])} disabled={!!trim}>Reset</button>}
                  <button className="btn sm primary" onClick={() => void applyTrim()} disabled={!trimmed || !!trim || saving}><Icon name="scissors" size={14} />Apply trim</button>
                </div>
              </div>
              <TrimBar blob={result.blob} durationMs={result.durationMs} start={range[0]} end={range[1]} pos={pos} onChange={(a, b) => setRange([a, b])} onSeek={seek} />
              <p className="hint">{trimmed ? `Keeps ${fmtDuration(range[1] - range[0])} of ${fmtDuration(result.durationMs)}. ` : ''}Only possible now - a saved recording cannot be trimmed.</p>
            </div>
          )}
          <div className="row gap6 wrap">
            <button className="btn sm" onClick={frameAsThumb} data-testid="thumb-frame"><Icon name="image" size={14} />Use the current picture as thumbnail</button>
            <button className="btn sm" onClick={() => downloadBlob(result.blob, fileName)}><Icon name="download" size={14} />Download a copy</button>
            <button className="btn sm danger-ghost" onClick={() => void discard()} disabled={saving || !!trim} data-testid="discard-take">Discard this take</button>
          </div>
        </details>
      </aside>
    </div>
  )
}

/** Progress ring while saving, then the success card. */
function Saved({ id }: { id: string }) {
  const lib = useStore(libraryStore)
  const r = lib.items.find((x) => x.id === id)
  const close = () => savedStore.set(null)
  useEffect(() => { if (!r) close() }, [r])   // eslint-disable-line react-hooks/exhaustive-deps
  if (!r) return null
  const p = r.status === 'cloud' ? 1 : r.status === 'uploading' ? Math.max(0.05, r.progress ?? 0.05) : 0
  const C = 2 * Math.PI * 52
  const copy = async () => { if (r.cloud && (await copyText(r.cloud.webUrl))) toast('Link copied', 'ok'); else toast('The link could not be copied here.', 'err') }
  const stage = p < 0.1 ? 'Getting ready…' : p < 0.62 ? 'Sending the video to SharePoint…' : p < 0.8 ? 'Checking the saved file byte for byte…' : p < 0.9 ? 'Sealing the record…' : 'Finishing…'
  return (
    <div className="studio single">
      <div className={`card saved-card st-${r.status}`} data-testid="saved-card" data-status={r.status}>
        {r.status === 'uploading' && <>
          <div className="ring" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p * 100)} aria-label="Saving to SharePoint">
            <svg viewBox="0 0 120 120" width="150" height="150"><circle cx="60" cy="60" r="52" className="ring-bg" /><circle cx="60" cy="60" r="52" className="ring-fg" strokeDasharray={C} strokeDashoffset={C * (1 - p)} /></svg>
            <b>{Math.round(p * 100)}%</b>
          </div>
          <h2>Saving to SharePoint…</h2>
          <p className="lead" aria-live="polite">{stage}</p>
          <p className="hint">You can keep working - the upload continues in the background.</p>
        </>}
        {r.status === 'cloud' && <>
          <div className="saved-check" aria-hidden="true"><Icon name="check" size={46} /></div>
          <h2>Saved to SharePoint</h2>
          <p className="lead"><b>{r.title}</b> · {fmtDuration(r.durationMs)} · {fmtSize(r.size)}</p>
          <div className="saved-facts">
            <span className="badge ok"><Icon name="shield" size={13} />{r.cloud?.verified === 'sha256' ? 'Verified byte for byte' : 'Size verified'}</span>
            <span className="badge"><Icon name="lock" size={13} />Permanent record</span>
            {r.cloud?.label && <span className={`badge${r.cloud.labelState === 'applied' ? ' ok' : ' warn'}`} title={r.cloud.labelNote} data-testid="label-badge"><Icon name="tag" size={13} />{r.cloud.labelState === 'applied' ? `Label: ${r.cloud.label}` : `Label "${r.cloud.label}" not applied`}</span>}
            <span className="badge mono" title={r.sha256}>SHA-256 {shortHash(r.sha256)}</span>
          </div>
          <div className="row gap10 center wrap">
            {r.cloud && <a className="btn primary xl" href={openInSharePoint(r.cloud.site, r.cloud.path)} target="_blank" rel="noreferrer" data-testid="open-sp"><Icon name="site" />Open in SharePoint</a>}
            <button className="btn xl" onClick={() => void copy()} data-testid="copy-link"><Icon name="link" />Copy link</button>
          </div>
          <div className="row gap6 center wrap">
            <button className="btn sm" onClick={() => openShare(r.id)}><Icon name="share" size={14} />Share…</button>
            <button className="btn sm" onClick={() => openCertificate(r.id)}><Icon name="cert" size={14} />Record certificate</button>
            <button className="btn sm" onClick={() => { close(); openRecording(r.id); go('library') }}><Icon name="play" size={14} />Watch</button>
            <button className="btn sm" onClick={close} data-testid="record-another"><Icon name="record" size={14} />Record another</button>
          </div>
        </>}
        {r.status === 'failed' && <>
          <div className="saved-check bad" aria-hidden="true"><Icon name="alert" size={42} /></div>
          <h2>Not saved to SharePoint yet</h2>
          <p className="lead">Your recording is safe on this device. {r.note}</p>
          <div className="row gap10 center wrap">
            <button className="btn primary xl" onClick={() => void uploadRecording(r.id)}><Icon name="retry" />Try again</button>
            <button className="btn xl" onClick={() => { close(); go('library') }}>Go to the library</button>
          </div>
        </>}
        {r.status === 'local' && <>
          <div className="saved-check" aria-hidden="true"><Icon name="check" size={46} /></div>
          <h2>Saved on this device</h2>
          <p className="lead"><b>{r.title}</b> · {fmtDuration(r.durationMs)} · {fmtSize(r.size)}</p>
          <p className="hint">{r.note || (cloudAvailable ? 'It goes to SharePoint as soon as a place to save is chosen.' : 'Kept on this device: SharePoint is not connected to this app.')}</p>
          <div className="row gap10 center wrap">
            <button className="btn primary xl" onClick={() => { close(); openRecording(r.id); go('library') }}><Icon name="play" />Watch</button>
            <button className="btn xl" onClick={close} data-testid="record-another"><Icon name="record" />Record another</button>
          </div>
        </>}
        {retentionLabel() && r.status === 'uploading' && <p className="hint">The retention label "{retentionLabel()}" is applied after the upload.</p>}
      </div>
    </div>
  )
}

export function RecordPage() {
  const rec = useStore(recorderStore)
  const pop = useStore(popoutStore)
  const saved = useStore(savedStore)
  const busy = pop.stage === 'opening' || pop.stage === 'waiting' || pop.stage === 'recording'
  if (rec.phase === 'review' && rec.result) return <div className="page"><Review key={rec.result.createdAt} result={rec.result} /></div>
  if (saved && rec.phase === 'idle' && !busy) return <div className="page"><Saved id={saved} /></div>
  if (busy && (pop.strategy === 'A' || rec.phase === 'idle')) return <div className="page"><PopoutPane /></div>
  if (rec.phase === 'idle' || rec.phase === 'popout') return <div className="page">{canScreen ? <Setup /> : <NeedsComputer />}</div>
  return <div className="page"><Live /></div>
}
/** Used by the keyboard shortcut and the dashboard: leaving the success card for a new recording. */
export const dismissSaved = () => savedStore.set(null)

