/**
 * Screen capture through a pop-out window.
 *
 * The Power Apps player embeds code apps in an iframe that does NOT delegate
 * `display-capture`, so getDisplayMedia() can never work inside the app frame. A top-level window is not bound by
 * the frame's permissions policy, so the screen is captured there:
 *
 *  A. "app" pop-out: the app's own URL is opened with `#srcapture=<options>`; it renders only the capture UI
 *     (CaptureApp.tsx), runs the full recorder and posts the finished Blob back (postMessage, nonce-checked,
 *     and the receiver checks `event.source === popup`).
 *  B. "hosted" pop-out: if A does not report ready within 8 s (the app URL may not load outside the player), an
 *     about:blank window is used instead. It is same-origin with this frame, so this frame builds its small UI,
 *     asks ITS navigator for the display stream on the user's click there, and records here as usual.
 *  C. Nothing can be opened: record with the system tool and use "Import a file" (Record > More options).
 */
import { captureHash, type CapturePayload } from '../lib/dev'
import { fmtDuration } from '../lib/format'
import { log } from '../lib/oplog'
import { lsGet, lsSet } from '../lib/scope'
import { optionsStore, settingsStore } from '../lib/settings'
import { createStore } from '../lib/store'
import { toast } from '../lib/toast'
import { brandColors, brandStore, fullName, onColor, watermarkText } from '../lib/brand'
import { displayUser } from './identity'
import { acceptResult, cancelRecording, consentStore, nudgeConsent, stoppedBeforeStart, recorderStore, setRecorder, startRecording, stopRecording, togglePause, type RecResult } from './recorder'

export type PopStage = 'idle' | 'opening' | 'waiting' | 'recording' | 'blocked' | 'needclick'
export interface PopState { stage: PopStage; strategy: '' | 'A' | 'B'; phase: string; elapsedMs: number; message: string; last: string }
export const popoutStore = createStore<PopState>({ stage: 'idle', strategy: '', phase: '', elapsedMs: 0, message: '', last: '' })
const set = (p: Partial<PopState>) => popoutStore.set((s) => ({ ...s, ...p }))

export const rememberedStrategy = () => lsGet<string>('captureStrategy', '')
const FEATURES = 'popup=yes,width=860,height=760'
const HANDSHAKE_MS = 8000

let popup: Window | null = null
let nonce = ''
let ready = false
let gotResult = false
let watch = 0
let handshake = 0
let unsub: (() => void) | null = null

const newNonce = () => { const a = new Uint8Array(16); crypto.getRandomValues(a); return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('') }
const isClosed = (w: Window | null) => { try { return !w || w.closed } catch { return true } }

function reset(stage: PopStage = 'idle', message = '') {
  clearInterval(watch); clearTimeout(handshake)
  window.removeEventListener('message', onMessage)
  unsub?.(); unsub = null
  popup = null; ready = false
  if (recorderStore.get().phase === 'popout') setRecorder({ phase: 'idle', elapsedMs: 0 })
  set({ stage, message, phase: '', elapsedMs: 0 })
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function onMessage(e: MessageEvent) {
  const d: any = e.data
  if (!popup || e.source !== popup || !d || d.vr !== nonce) return          // only our own pop-out, only this session
  if (d.type === 'ready') {
    if (!ready) log('popout: app pop-out is ready (strategy A)')
    ready = true
    clearTimeout(handshake)
    set({ stage: 'waiting', strategy: 'A' })
    try { const b = brandStore.get(); popup.postMessage({ vr: nonce, type: 'hello', brand: { packaged: b.packaged, logo: b.uploaded || b.source !== 'bundled' ? b.logo : '', colors: brandColors() } }, '*') } catch { /* ignore */ }
  } else if (d.type === 'state') {
    const active = ['recording', 'paused', 'countdown', 'starting', 'stopping', 'region', 'armed'].includes(String(d.phase))
    set({ stage: active ? 'recording' : 'waiting', phase: String(d.phase), elapsedMs: Number(d.elapsedMs) || 0 })
    setRecorder({ elapsedMs: Number(d.elapsedMs) || 0 })
  } else if (d.type === 'result' && d.blob instanceof Blob) {
    gotResult = true
    const src = e.source as Window
    void (async () => {
      try {
        // Copy the bytes into this frame before the pop-out closes.
        const blob = new Blob([await (d.blob as Blob).arrayBuffer()], { type: String(d.mime || d.blob.type || 'video/webm') })
        if (!blob.size) throw new Error('the pop-out returned an empty recording')
        const r: RecResult = {
          blob, mime: blob.type, ext: /mp4/.test(blob.type) ? 'mp4' : 'webm', durationMs: Number(d.durationMs) || 0, thumb: typeof d.thumb === 'string' ? d.thumb : undefined,
          width: Number(d.width) || 0, height: Number(d.height) || 0, createdAt: new Date().toISOString(),
          bookmarks: Array.isArray(d.bookmarks) ? d.bookmarks : [], transcript: Array.isArray(d.transcript) ? d.transcript : [],
          unverified: d.unverified === true, detail: typeof d.detail === 'string' ? d.detail : undefined,
        }
        try { src.postMessage({ vr: nonce, type: 'ack' }, '*') } catch { /* ignore */ }
        lsSet('captureStrategy', 'A')
        reset()
        set({ last: 'A - app pop-out window' })
        acceptResult(r, `pop-out window (strategy A): ${String(d.pipeline ?? '')}`)
      } catch (err) {
        log(`popout: could not take over the recording - ${String(err)}`)
        toast('The recording could not be handed over from the pop-out window. Use Download in the pop-out, then Record > More options > Import a file.', 'err')
        reset()
      }
    })()
  }
}

let scheduledAt = 0
function payload(): CapturePayload {
  const o = optionsStore.get(), s = settingsStore.get()
  return {
    nonce, micOn: o.micOn, micId: o.micId, systemAudio: o.systemAudio, quality: o.quality,
    watermark: s.watermark ? watermarkText(displayUser().name) : null, countdown: s.countdown, maxMinutes: s.maxMinutes, captions: o.captions, autoPause: o.autoPause, region: o.region, theme: s.theme,
    noiseSuppression: o.noiseSuppression, echoCancellation: o.echoCancellation,
    introCard: o.introCard, outroCard: o.outroCard, cardTitle: o.cardTitle.slice(0, 80), presenter: displayUser().name, startAt: scheduledAt || undefined,
  }
}

/** Opens the capture pop-out. Must be called from a click. */
export function startPopout(startAt = 0) {
  scheduledAt = startAt
  if (settingsStore.get().requireConsent && !consentStore.get()) { nudgeConsent(); return }
  if (popup && !isClosed(popup)) { focusPopout(); return }
  nonce = newNonce(); ready = false; gotResult = false
  const hosted = rememberedStrategy() === 'B'
  let w: Window | null = null
  try { w = window.open(hosted ? 'about:blank' : window.location.href.split('#')[0] + captureHash(payload()), 'sr-capture', FEATURES) } catch (e) { log(`popout: window.open threw ${String(e)}`) }
  if (!w) {
    log('popout: the browser blocked the pop-out window')
    set({ stage: 'blocked', strategy: '', message: `The browser blocked the pop-out window. Allow pop-ups for ${window.location.hostname || 'this site'} (and apps.powerapps.com) - click the blocked pop-up icon at the right end of the address bar, choose "Always allow", then press the button again.` })
    return
  }
  popup = w
  recorderStore.get().error && setRecorder({ error: null })
  if (hosted) { void hostCapture(w); return }
  log('popout: opening the app pop-out (strategy A), waiting up to 8 s for it to report ready')
  set({ stage: 'opening', strategy: 'A', message: '', elapsedMs: 0, phase: '' })
  setRecorder({ phase: 'popout', elapsedMs: 0, error: null })
  window.addEventListener('message', onMessage)
  handshake = window.setTimeout(() => {
    if (ready || !popup) return
    log('popout: no ready signal after 8 s - switching to the hosted about:blank window (strategy B)')
    const p = popup
    window.removeEventListener('message', onMessage)
    clearInterval(watch)
    if (recorderStore.get().phase === 'popout') setRecorder({ phase: 'idle' })
    try { p.location.replace('about:blank') } catch { /* cross-origin edge: handled by the timeout below */ }
    void hostCapture(p)
  }, HANDSHAKE_MS)
  watch = window.setInterval(() => {
    if (!popup || !isClosed(popup)) return
    if (gotResult) return
    if (!ready) {
      // Closed (or cut off by the browser) before the app loaded there: offer the hosted window, which needs a fresh click.
      log('popout: the app pop-out closed before it was ready')
      reset('needclick', 'The pop-out window closed before it was ready. Press the button to open a simple capture window instead.')
      lsSet('captureStrategy', 'B')
    } else {
      window.setTimeout(() => { if (!gotResult && popoutStore.get().stage !== 'idle') { log('popout: closed without a recording'); toast('The pop-out window was closed before a recording was finished - nothing was recorded.', 'info'); reset() } }, 1500)
      clearInterval(watch)
    }
  }, 500)
}

export function focusPopout() { try { popup?.focus() } catch { /* ignore */ } }
export function cancelPopout() {
  const p = popup
  if (popoutStore.get().strategy === 'B') cancelRecording()
  reset()
  try { p?.close() } catch { /* ignore */ }
}
export function dismissPopout() { reset() }
/** Stop / pause from the main window (button or R / P key). */
export function popoutCommand(cmd: 'stop' | 'pause') {
  const st = popoutStore.get()
  if (st.strategy === 'B') { if (cmd === 'stop') void stopRecording(); else togglePause(); return }
  try { popup?.postMessage({ vr: nonce, type: 'cmd', cmd }, '*') } catch { /* ignore */ }
}

// ------------------------------------------------------------------ strategy B: about:blank window hosted by this frame
async function hostCapture(w: Window) {
  set({ stage: 'opening', strategy: 'B', message: '', elapsedMs: 0, phase: '' })
  // Wait until the window really shows a same-origin about:blank document.
  let doc: Document | null = null
  for (let i = 0; i < 40 && !doc; i++) {
    try { if (w.location.href === 'about:blank' && w.document?.body) doc = w.document } catch { /* still navigating / cross-origin */ }
    if (!doc) await new Promise((r) => setTimeout(r, 100))
    if (isClosed(w)) break
  }
  if (!doc || isClosed(w)) {
    log('popout: the hosted capture window is not reachable')
    try { w.close() } catch { /* ignore */ }
    lsSet('captureStrategy', 'B')
    reset('needclick', 'The first pop-out could not load the app. Press the button to open a simple capture window instead.')
    return
  }
  const md = (() => { try { return w.navigator.mediaDevices } catch { return null } })()
  if (!md?.getDisplayMedia) {
    try { w.close() } catch { /* ignore */ }
    reset('blocked', 'This browser does not offer screen capture in a pop-out window either. Record with your system tool (Windows: Win+Alt+R or the Snipping Tool) and use Record > More options > Import a file.')
    return
  }
  popup = w
  log('popout: hosted capture window ready (strategy B)')
  const dark = settingsStore.get().theme === 'dark'
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, css: string, text = ''): HTMLElementTagNameMap[K] => { const n = doc!.createElement(tag); n.style.cssText = css; if (text) n.textContent = text; return n }
  const bc = brandColors(), bs = brandStore.get()
  doc.title = `${fullName()} - screen capture`
  doc.body.style.cssText = `margin:0;font:15px/1.5 "Segoe UI",system-ui,sans-serif;background:${dark ? '#0f1220' : '#f3f5fb'};color:${dark ? '#eef0f8' : '#1a1d2b'};display:flex;min-height:100vh`
  doc.body.textContent = ''
  const box = el('div', 'margin:auto;padding:28px;max-width:420px;text-align:center')
  const head = el('div', 'display:flex;align-items:center;justify-content:center;gap:10px;margin:0 0 18px;font-weight:700')
  if (bs.logo) { const img = el('img', 'height:36px;max-width:140px;object-fit:contain'); img.src = bs.logo; img.alt = `${fullName()} logo`; head.append(img) }
  head.append(el('span', '', fullName()))
  const h = el('h1', 'font-size:20px;margin:0 0 8px', 'Screen recording')
  const hint = el('p', 'margin:0 0 18px;opacity:.8', 'Press Start, then pick "Entire screen" or another window (not this small window). The recording is sent straight back to the main window.')
  const timer = el('div', 'font:600 34px/1.2 "Segoe UI",system-ui,sans-serif;font-variant-numeric:tabular-nums;margin:6px 0 16px;display:none', '00:00')
  const btnCss = 'font:600 15px "Segoe UI",system-ui,sans-serif;padding:12px 22px;border-radius:999px;border:0;cursor:pointer;margin:4px;min-height:44px'
  const start = el('button', `${btnCss};background:${bc ? bc.primary : '#e5484d'};color:${bc ? onColor(bc.primary) : '#fff'}`, 'Start recording')
  const pause = el('button', `${btnCss};background:${dark ? '#2a2f45' : '#dfe3f0'};color:inherit;display:none`, 'Pause')
  const stop = el('button', `${btnCss};background:#e5484d;color:#fff;display:none`, 'Stop')
  const status = el('p', 'margin:14px 0 0;opacity:.75;min-height:1.5em', '')
  status.setAttribute('aria-live', 'polite')
  box.append(head, h, hint, timer, start, pause, stop, status)
  doc.body.append(box)
  set({ stage: 'waiting', strategy: 'B' })

  start.addEventListener('click', () => { status.textContent = 'Choose what to share...'; void startRecording({ host: w, startAt: scheduledAt || undefined }) })
  pause.addEventListener('click', () => togglePause())
  stop.addEventListener('click', () => void stopRecording())
  const render = () => {
    const r = recorderStore.get()
    const active = r.phase === 'recording' || r.phase === 'paused'
    try {
      start.style.display = r.phase === 'idle' ? '' : 'none'
      pause.style.display = stop.style.display = active ? '' : 'none'
      timer.style.display = active || r.phase === 'countdown' ? '' : 'none'
      timer.textContent = r.phase === 'countdown' ? String(r.count) : fmtDuration(r.elapsedMs)
      pause.textContent = r.phase === 'paused' ? 'Resume' : 'Pause'
      status.textContent = r.phase === 'recording' ? 'Recording - you can minimise this window, but keep it open.' : r.phase === 'paused' ? 'Paused' : r.phase === 'stopping' ? 'Finishing...' : r.phase === 'region' ? 'Go back to the main window and choose the area to record.' : r.phase === 'armed' ? `Starts automatically in ${r.count} s.` : r.phase === 'starting' ? 'Choose what to share...' : r.error ? `${r.error.title}. ${r.error.message}` : ''
    } catch { /* window gone */ }
    if (active || r.phase === 'starting' || r.phase === 'countdown' || r.phase === 'stopping' || r.phase === 'region' || r.phase === 'armed') set({ stage: 'recording', phase: r.phase, elapsedMs: r.elapsedMs })
    else if (r.phase === 'review') {
      lsSet('captureStrategy', 'B')
      const p = popup
      reset()
      set({ last: 'B - hosted about:blank window' })
      try { p?.close() } catch { /* ignore */ }
    } else if (popoutStore.get().stage === 'recording') set({ stage: 'waiting', phase: '', elapsedMs: 0 })
  }
  unsub = recorderStore.subscribe(render)
  watch = window.setInterval(() => {
    if (!isClosed(w)) return
    const ph = recorderStore.get().phase
    if (ph === 'recording' || ph === 'paused') { log('popout: the capture window was closed - stopping and keeping the recording'); clearInterval(watch); void stopRecording(); return }
    if (ph === 'stopping' || ph === 'review') return
    if (ph === 'starting' || ph === 'countdown' || ph === 'region' || ph === 'armed') stoppedBeforeStart('the capture window was closed')
    else toast('The capture window was closed - nothing was recorded.', 'info')
    reset()
  }, 500)
}

window.addEventListener('pagehide', () => { try { popup?.close() } catch { /* ignore */ } })
