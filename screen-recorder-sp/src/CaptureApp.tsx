/**
 * The capture pop-out (strategy A). Rendered instead of the whole app when the URL carries `#vrcapture=...`.
 * No connectors, no library, no sign-in: it records the screen with the options handed over by the main window
 * and posts the finished recording back to `window.opener`.
 */
import { useEffect, useRef, useState } from 'react'
import { adoptBrand, fullName, type Brand, type BrandColors } from './lib/brand'
import type { CapturePayload } from './lib/dev'
import { downloadBlob, fmtDuration, fmtSize } from './lib/format'
import { DEFAULT_SETTINGS, optionsStore, settingsStore } from './lib/settings'
import { useStore } from './lib/store'
import {
  addBookmark, cancelRecording, captionStore, clearRecError, engineOverrides, recorderStore, startRecording, stopRecording, toggleMic, togglePause, type RecResult,
} from './services/recorder'
import { Icon } from './components/Icon'
import { StreamView, Toasts } from './components/common'
import { BrandLogo, BrandName } from './components/Brand'

const opener = (): Window | null => { try { return window.opener && window.opener !== window ? (window.opener as Window) : null } catch { return null } }

export default function CaptureApp({ p }: { p: CapturePayload }) {
  const rec = useStore(recorderStore)
  const cap = useStore(captionStore)
  const [sent, setSent] = useState<'no' | 'sending' | 'done' | 'stuck'>('no')
  const result = useRef<RecResult | null>(null)
  const post = (msg: Record<string, unknown>) => { try { opener()?.postMessage({ vr: p.nonce, ...msg }, '*') } catch { /* opener gone */ } }

  // Take over the options of the main window (nothing is read from or written to this window's own settings).
  useEffect(() => {
    engineOverrides.watermarkName = p.watermark
    engineOverrides.presenter = p.presenter ?? ''
    document.title = `${fullName()} - screen capture`
    settingsStore.set({ ...DEFAULT_SETTINGS, brandColors: settingsStore.get().brandColors, theme: p.theme, countdown: p.countdown, maxMinutes: p.maxMinutes, requireConsent: false, watermark: !!p.watermark })
    optionsStore.set((o) => ({ ...o, mode: p.mode, micOn: p.micOn, micId: p.micId, cameraId: p.cameraId, systemAudio: p.systemAudio, corner: p.corner, quality: p.quality, captions: p.captions, softFocus: p.softFocus, camShape: p.camShape ?? 'circle', camBorder: p.camBorder ?? true, camFilter: p.camFilter ?? 'none', noiseSuppression: p.noiseSuppression ?? true, echoCancellation: p.echoCancellation ?? true, introCard: !!p.introCard, outroCard: !!p.outroCard, cardTitle: p.cardTitle ?? '' }))
    const onMsg = (e: MessageEvent) => {
      const d = e.data as { vr?: string; type?: string; cmd?: string; brand?: { packaged: Brand; logo: string; colors: BrandColors | null } } | null
      if (!d || d.vr !== p.nonce || e.source !== opener()) return
      if (d.type === 'hello' && d.brand?.packaged) { adoptBrand(d.brand); document.title = `${fullName()} - screen capture` }
      else if (d.type === 'ack') { setSent('done'); setTimeout(() => window.close(), 150) }
      else if (d.type === 'cmd' && d.cmd === 'stop') void stopRecording()
      else if (d.type === 'cmd' && d.cmd === 'pause') togglePause()
    }
    window.addEventListener('message', onMsg)
    post({ type: 'ready' })
    const again = window.setInterval(() => post({ type: 'ready' }), 1500)     // the opener may attach its listener late
    const stopAgain = window.setTimeout(() => clearInterval(again), 9000)
    return () => { window.removeEventListener('message', onMsg); clearInterval(again); clearTimeout(stopAgain) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { post({ type: 'state', phase: rec.phase, elapsedMs: Math.round(rec.elapsedMs) }) })     // live timer in the main window

  useEffect(() => {
    if (rec.phase !== 'review' || !rec.result || result.current === rec.result) return
    const r = (result.current = rec.result)
    setSent('sending')
    post({ type: 'result', blob: r.blob, mime: r.mime, durationMs: r.durationMs, thumb: r.thumb, width: r.width, height: r.height, bookmarks: r.bookmarks, transcript: r.transcript, unverified: !!r.unverified, detail: r.detail, pipeline: recorderStore.get().pipeline })
    const t = window.setTimeout(() => setSent((s) => (s === 'sending' ? 'stuck' : s)), 6000)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rec.phase, rec.result])

  const active = rec.phase === 'recording' || rec.phase === 'paused'
  const r = result.current
  return (
    <div className="capture">
      <header><BrandLogo size={30} /><BrandName /><span className="pill">Screen capture</span></header>
      {rec.phase === 'idle' && (
        <div className="capture-body">
          <h1>{p.mode === 'both' ? 'Record screen + camera' : 'Record your screen'}</h1>
          <p className="lead">Press Start, then pick <b>Entire screen</b> or <b>another window</b> in the browser dialog - not the Power Apps tab itself, and not this small window.</p>
          <ul className="capture-facts">
            <li><Icon name="mic" size={15} />Microphone {p.micOn ? 'on' : 'off'}</li>
            <li><Icon name="speaker" size={15} />System audio {p.systemAudio ? 'on (tick "Share audio")' : 'off'}</li>
            {p.mode === 'both' && <li><Icon name="camera" size={15} />Camera bubble</li>}
            {p.watermark && <li><Icon name="shield" size={15} />Watermark</li>}
          </ul>
          {rec.error && <div className="alert" role="alert"><Icon name="alert" size={20} /><div className="alert-body"><b>{rec.error.title}</b><p>{rec.error.message}</p><div><button className="btn sm" onClick={clearRecError}>Dismiss</button></div></div></div>}
          <button className="rec-btn" onClick={() => void startRecording()} data-autofocus><span className="rec-btn-dot" /><span>Start recording</span></button>
          <p className="hint">When you stop, the recording goes straight back to the main window for review and saving, and this window closes.</p>
        </div>
      )}
      {rec.phase !== 'idle' && rec.phase !== 'review' && (
        <div className="capture-body">
          <div className={`stage card live${rec.phase === 'recording' ? ' is-rec' : ''}`}>
            {rec.monitor ? <StreamView stream={rec.monitor} className="stage-video contain" /> : <div className="stage-placeholder"><div className="spinner" /><p>Answer the browser prompt…</p></div>}
            {rec.phase === 'countdown' && <div className="countdown" aria-live="assertive"><span key={rec.count}>{rec.count}</span></div>}
            {active && <div className={`rec-pill${rec.phase === 'paused' ? ' paused' : ''}`} role="timer"><span className="rec-dot" />{rec.phase === 'paused' ? 'PAUSED' : 'REC'}<b>{fmtDuration(rec.elapsedMs)}</b></div>}
            {(cap.interim || cap.lines.length > 0) && active && <div className="cc-overlay">{cap.interim || cap.lines[cap.lines.length - 1]?.text}</div>}
          </div>
          {active ? (
            <div className="row gap10 center">
              {rec.hasMic && <button className="btn" onClick={toggleMic} aria-pressed={rec.micMuted}><Icon name={rec.micMuted ? 'micOff' : 'mic'} />{rec.micMuted ? 'Unmute' : 'Mute'}</button>}
              <button className="btn" onClick={() => addBookmark()} title="Add a bookmark at this moment"><Icon name="bookmark" />{rec.bookmarks.length || ''}</button>
              <button className="btn" onClick={togglePause}><Icon name={rec.phase === 'paused' ? 'play' : 'pause'} />{rec.phase === 'paused' ? 'Resume' : 'Pause'}</button>
              <button className="rec-btn stop" onClick={() => void stopRecording()}><Icon name="stop" /><span>Stop</span></button>
            </div>
          ) : <div className="row center"><button className="btn" onClick={cancelRecording} disabled={rec.phase === 'stopping'}><Icon name="x" />Cancel</button></div>}
          <p className="hint center-text">{rec.phase === 'stopping' ? 'Preparing your video…' : 'You can minimise this window while recording - keep it open. "Stop sharing" in the browser bar also stops and keeps the recording.'}</p>
        </div>
      )}
      {rec.phase === 'review' && r && (
        <div className="capture-body">
          <div className="empty-ic"><Icon name={sent === 'stuck' ? 'alert' : 'check'} size={30} /></div>
          <h1>{sent === 'stuck' ? 'The main window did not answer' : 'Sending the recording back…'}</h1>
          <p className="lead">{fmtDuration(r.durationMs)} · {fmtSize(r.blob.size)}</p>
          {r.unverified && <p className="hint">This window could not check the file. It is handed over as it is - nothing is thrown away.</p>}
          {sent !== 'stuck' && <button className="btn sm" onClick={() => downloadBlob(r.blob, `Screen recording.${r.ext}`)}><Icon name="download" size={15} />Download raw file</button>}
          {sent === 'stuck' && (
            <>
              <p className="lead">Download the recording here, then use <b>Import video</b> in Video Recorder to save it to your library.</p>
              <button className="btn primary xl" onClick={() => downloadBlob(r.blob, `Screen recording.${r.ext}`)}><Icon name="download" />Download recording</button>
            </>
          )}
        </div>
      )}
      <Toasts />
    </div>
  )
}
