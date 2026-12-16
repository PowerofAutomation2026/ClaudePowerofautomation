/**
 * Recording engine - SCREEN RECORDING ONLY. Lives outside React so a recording keeps running while you browse the
 * app. It also runs inside the capture pop-out window (see popout.ts / CaptureApp.tsx).
 *
 *  - The shared screen ALWAYS goes through a fixed-size canvas (the preset size, letterboxed) and is encoded as WebM
 *    (VP9, then VP8; MP4 only as the last resort). The encoder never sees the display track itself: no resolution
 *    change when a window is resized, no odd frame sizes, no variable frame rate.
 *  - The same canvas applies the live effects: region capture (crop), zoom & pan, spotlight, pen / highlighter /
 *    laser, intro and outro cards and the watermark.
 *  - The draw loop is driven by a ticker that keeps running in background / minimised windows: blob Web Worker ->
 *    same-origin worker file (ticker.js) -> WebAudio clock -> page timers, each tried for 500 ms.
 *  - Microphone and system/tab audio are mixed with WebAudio into ONE track.
 *  - A recorder that produces no data is restarted on the next pipeline. A recorder that dies mid-recording is
 *    replaced by a new one and the parts are joined afterwards. Bytes are never thrown away: a result the browser
 *    cannot verify still goes to Review ("Save anyway" / "Download raw file").
 *  - Every stage writes a `rec:` line to the operation log (Diagnostics).
 */
import { loadVideo } from '../lib/media'
import { QUALITY, type Bookmark, type TranscriptLine } from '../types'
import { stamp } from '../lib/format'
import { log } from '../lib/oplog'
import { optionsStore, settingsStore } from '../lib/settings'
import { createStore } from '../lib/store'
import { toast } from '../lib/toast'
import { appName, brandColors, brandStore, orgName, watermarkText } from '../lib/brand'
import { displayUser } from './identity'
import { speechSupported, startSpeech } from './speech'
import { joinVideos } from './trim'
import { fixWebmDuration } from './webm'

export type Phase = 'idle' | 'starting' | 'region' | 'armed' | 'countdown' | 'recording' | 'paused' | 'stopping' | 'review' | 'popout'
export interface RecError { title: string; message: string; iframe: boolean; popout?: boolean }
export interface RecResult { blob: Blob; mime: string; ext: string; durationMs: number; thumb?: string; width: number; height: number; createdAt: string; bookmarks: Bookmark[]; transcript: TranscriptLine[]; unverified?: boolean; detail?: string }
export interface RecorderState {
  phase: Phase
  count: number
  elapsedMs: number
  error: RecError | null
  micMuted: boolean
  hasMic: boolean
  hasCanvas: boolean            // live tools are available
  monitor: MediaStream | null   // live picture of what is being recorded
  result: RecResult | null
  bookmarks: Bookmark[]
  pipeline: string              // how the current / last recording was captured (Diagnostics)
  startAt: number               // scheduled start (epoch ms) while phase === 'armed'
  autoPaused: boolean           // paused by "auto-pause on silence"
}
export const recorderStore = createStore<RecorderState>({ phase: 'idle', count: 0, elapsedMs: 0, error: null, micMuted: false, hasMic: false, hasCanvas: false, monitor: null, result: null, bookmarks: [], pipeline: '', startAt: 0, autoPaused: false })
const set = (p: Partial<RecorderState>) => recorderStore.set((s) => ({ ...s, ...p }))

/** Consent tick for the "Require recording consent" setting (per session, reset after each recording). */
export const consentStore = createStore(false)
/** Counts attempts to start without the consent tick: the Record page shakes and highlights the consent box on every change. */
export const consentNudge = createStore(0)
let nudgedAt = 0
export const lastNudgeAt = () => nudgedAt
export const nudgeConsent = () => { nudgedAt = Date.now(); consentNudge.set((n) => n + 1) }
/** Live captions: the line being spoken and the finished lines so far. */
export const captionStore = createStore<{ interim: string; lines: TranscriptLine[] }>({ interim: '', lines: [] })
/** Drawing tools for the composited picture. */
export type Tool = 'off' | 'pen' | 'highlighter' | 'laser'
export const annotStore = createStore<{ tool: Tool; color: string; count: number }>({ tool: 'off', color: '#ff4d67', count: 0 })
/** Set once screen capture turned out to be blocked by the embedding frame: recording then uses the pop-out window. */
export const screenBlockedStore = createStore(false)

/** Live picture effects. `region` and `zoomAt` are in SOURCE coordinates (0..1 of the shared screen); `spot` is in picture coordinates. */
export interface Rect { x: number; y: number; w: number; h: number }
export type Pick = 'off' | 'region' | 'zoom' | 'spot'
export interface FxState { region: Rect | null; zoom: number; zoomAt: { x: number; y: number }; spot: { on: boolean; shape: 'circle' | 'rect'; x: number; y: number; size: number }; pick: Pick }
const FX0: FxState = { region: null, zoom: 1, zoomAt: { x: 0.5, y: 0.5 }, spot: { on: false, shape: 'circle', x: 0.5, y: 0.5, size: 0.2 }, pick: 'off' }
export const fxStore = createStore<FxState>(FX0)
/** Recording health, refreshed once a second while recording. */
export interface Health { fps: number; kbps: number; dropped: number; level: 'good' | 'fair' | 'poor' | 'idle' }
export const healthStore = createStore<Health>({ fps: 0, kbps: 0, dropped: 0, level: 'idle' })

export const devicesStore = createStore<{ mics: MediaDeviceInfo[] }>({ mics: [] })
export interface PreviewState { error: RecError | null; busy: boolean; live: boolean }
export const previewStore = createStore<PreviewState>({ error: null, busy: false, live: false })

/** Values the capture pop-out receives from the main app instead of reading them from stores. */
export const engineOverrides: { watermarkName?: string | null; presenter?: string } = {}

/** Display capture is encoded as WebM first: its muxer copes with anything a screen source does. MP4 is the last resort. */
export const MIME_CANDIDATES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1']
const supportsMime = (m: string) => { try { return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m) } catch { return false } }
export const pickMime = (): string => MIME_CANDIDATES.find(supportsMime) ?? ''

export const inIframe = (() => { try { return window !== window.top } catch { return true } })()
/** What the embedding frame's permissions policy says (Chromium only); null = unknown. */
export function policyAllows(feature: 'microphone' | 'display-capture'): boolean | null {
  try {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const fp = (document as any).featurePolicy ?? (document as any).permissionsPolicy
    return fp?.allowsFeature ? !!fp.allowsFeature(feature) : null
  } catch { return null }
}
/** Screen capture exists on desktop browsers only; iOS, Android and the Power Apps mobile webviews do not have it. */
export const canScreen = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function' && typeof MediaRecorder !== 'undefined'
export const canMic = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function'
export const isMobile = (() => {
  try {
    const ua = navigator.userAgent
    return /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)   // iPadOS reports itself as a Mac
  } catch { return false }
})()
/** True when the Power Apps host frame does not delegate display-capture: screen recording must happen in a pop-out window. */
export const needsPopout = () => inIframe && canScreen && (policyAllows('display-capture') === false || screenBlockedStore.get())
export { speechSupported }

// ------------------------------------------------------------------ friendly errors
type Step = 'screen' | 'microphone'
function friendly(e: unknown, step: Step): RecError {
  const name = (e as DOMException)?.name ?? ''
  const raw = String((e as Error)?.message ?? e)
  const blockedByFrame = inIframe && (policyAllows(step === 'screen' ? 'display-capture' : 'microphone') === false || /permissions? policy|feature policy|not allowed by the user agent or the platform in the current context/i.test(raw))
  log(`${step} capture failed: ${name} ${raw}`)
  if (blockedByFrame || (inIframe && name === 'SecurityError')) {
    if (step === 'screen') return { iframe: false, popout: true, title: 'Screen recording needs a pop-out window here',
      message: 'This app runs inside the Power Apps frame, which does not allow screen capture. Record the screen in a small pop-out window instead - the recording comes straight back here for review and saving.' }
    return { iframe: true, title: 'The Power Apps frame is blocking the microphone',
      message: 'This app is running inside the Power Apps host frame, and that frame does not pass microphone permission through. Open the app in its own window, or record without the microphone.' }
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    if (step === 'screen') return { iframe: false, popout: inIframe, title: 'Screen sharing was not started',
      message: `You closed the share dialog or the browser blocked it. Press Record again and choose a screen, window or tab.${inIframe ? ' If no share dialog appeared at all, the Power Apps host frame is blocking screen capture - use the pop-out window.' : ''}` }
    return { iframe: inIframe, title: 'Microphone permission is blocked',
      message: `Click the lock icon at the left of the address bar, set Microphone to "Allow", then try again.${inIframe ? ' If the browser never asked, the Power Apps host frame may be blocking it - open the app in its own window.' : ''}` }
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return { iframe: false, title: step === 'microphone' ? 'No microphone found' : 'Nothing to capture', message: step === 'microphone' ? 'Plug in a microphone, or turn the microphone off to record without your voice.' : 'The browser reported no capturable screen.' }
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return { iframe: false, title: `The ${step} is busy`, message: `Another app (Teams, Zoom...) may be using the ${step}. Close it and try again.` }
  }
  if (name === 'NotSupportedError' || name === 'TypeError') {
    return { iframe: inIframe, title: 'Recording is not supported here', message: `This browser or frame cannot capture the ${step}. Use a current Microsoft Edge or Chrome on a computer.${raw ? ` (${raw})` : ''}` }
  }
  return { iframe: inIframe, title: `Could not start the ${step}`, message: raw || 'Unknown error' }
}

// ------------------------------------------------------------------ devices + microphone check on the setup screen
export async function refreshDevices() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices()
    devicesStore.set({ mics: all.filter((d) => d.kind === 'audioinput' && d.deviceId) })
  } catch { /* enumerateDevices unavailable */ }
}
try { navigator.mediaDevices?.addEventListener?.('devicechange', () => void refreshDevices()) } catch { /* ignore */ }

const stopStream = (s: MediaStream | null | undefined) => s?.getTracks().forEach((t) => { try { t.stop() } catch { /* ignore */ } })
const micConstraints = (id: string): MediaTrackConstraints => ({ ...(id ? { deviceId: { exact: id } } : {}), echoCancellation: optionsStore.get().echoCancellation, noiseSuppression: optionsStore.get().noiseSuppression })
async function getMic(id: string): Promise<MediaStream> {
  try { return await navigator.mediaDevices.getUserMedia({ audio: micConstraints(id) }) }
  catch (e) { if (id && (e as DOMException)?.name === 'OverconstrainedError') return navigator.mediaDevices.getUserMedia({ audio: micConstraints('') }); throw e }
}

let previewMic: MediaStream | null = null
let previewSeq = 0
/** Microphone level meter on the setup screen, before anything is recorded. */
export async function startPreview() {
  const seq = ++previewSeq
  stopPreviewStreams()
  const o = optionsStore.get()
  if (!o.micOn || !canMic) { previewStore.set({ error: null, busy: false, live: false }); return }
  previewStore.set({ error: null, busy: true, live: false })
  let mic: MediaStream | null = null
  let error: RecError | null = null
  try { mic = await getMic(o.micId) } catch (e) { error = friendly(e, 'microphone') }
  if (seq !== previewSeq || recorderStore.get().phase !== 'idle') { stopStream(mic); return }
  previewMic = mic
  if (mic) attachMeter(mic)
  previewStore.set({ error, busy: false, live: !!mic })
  void refreshDevices()
}
function stopPreviewStreams() {
  stopStream(previewMic)
  previewMic = null
  if (!session) detachMeter()
}
export function stopPreview() {
  previewSeq++
  stopPreviewStreams()
  previewStore.set({ error: null, busy: false, live: false })
}

// ------------------------------------------------------------------ mic level meter (WebAudio)
let meterCtx: AudioContext | null = null
let analyser: AnalyserNode | null = null
let meterBuf: Uint8Array<ArrayBuffer> | null = null
function attachMeter(stream: MediaStream, ctx?: AudioContext, node?: AudioNode) {
  try {
    detachMeter()
    const c = ctx ?? (meterCtx = new AudioContext())
    analyser = c.createAnalyser()
    analyser.fftSize = 512
    meterBuf = new Uint8Array(analyser.fftSize)
    ;(node ?? c.createMediaStreamSource(stream)).connect(analyser)
  } catch (e) { log(`mic meter unavailable: ${String(e)}`) }
}
function detachMeter() {
  try { analyser?.disconnect() } catch { /* ignore */ }
  analyser = null
  if (meterCtx) { void meterCtx.close().catch(() => undefined); meterCtx = null }
}
/** 0..1 microphone level right now. */
export function getMicLevel(): number {
  if (!analyser || !meterBuf) return 0
  analyser.getByteTimeDomainData(meterBuf)
  let sum = 0
  for (let i = 0; i < meterBuf.length; i++) { const v = (meterBuf[i] - 128) / 128; sum += v * v }
  return Math.min(1, Math.sqrt(sum / meterBuf.length) * 3.2)
}

// ------------------------------------------------------------------ background-safe ticker with fallback
interface Ticker { stop: () => void; kind: () => string }
const WORKER_SRC = `let t=null;onmessage=function(e){if(e.data==='stop'){clearInterval(t);close()}else{clearInterval(t);t=setInterval(function(){postMessage(0)},e.data)}}`
type TickSource = (tick: () => void, fail: (why: string) => void, interval: number) => () => void
const workerSource = (make: () => { w: Worker; done?: () => void }): TickSource => (tick, fail, interval) => {
  const { w, done } = make()
  w.onmessage = tick
  w.onerror = (e) => { e.preventDefault?.(); fail(`worker error: ${e.message || 'blocked'}`) }
  w.postMessage(interval)
  return () => { try { w.postMessage('stop'); w.terminate() } catch { /* ignore */ } done?.() }
}
const TICK_SOURCES: Array<[string, TickSource]> = [
  // 1. inline worker: not throttled in background tabs, but a strict CSP (worker-src without blob:) blocks it
  ['worker', workerSource(() => { const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' })); return { w: new Worker(url), done: () => URL.revokeObjectURL(url) } })],
  // 2. the same worker as a same-origin file, which a CSP with worker-src 'self' allows
  ['file worker', workerSource(() => ({ w: new Worker(new URL('ticker.js', document.baseURI)) }))],
  // 3. the audio rendering thread as a clock: it keeps its pace in hidden and minimised windows
  ['audio clock', (tick, fail, interval) => {
    const ac = new AudioContext()
    const node = ac.createScriptProcessor(512, 1, 1)
    const mute = ac.createGain()
    mute.gain.value = 0
    let last = 0
    node.onaudioprocess = () => { const now = performance.now(); if (now - last >= interval - 7) { last = now; tick() } }
    node.connect(mute).connect(ac.destination)
    void ac.resume().catch(() => fail('audio context blocked'))
    return () => { node.onaudioprocess = null; try { node.disconnect(); mute.disconnect() } catch { /* ignore */ } void ac.close().catch(() => undefined) }
  }],
  // 4. page timers (MessageChannel hop + setTimeout: no 4 ms nesting clamp; slower while the window is hidden)
  ['page timer', (tick, _fail, interval) => {
    let timer = 0, off = false
    const ch = new MessageChannel()
    ch.port1.onmessage = () => { if (off) return; tick(); timer = window.setTimeout(() => ch.port2.postMessage(0), interval) }
    ch.port2.postMessage(0)
    return () => { off = true; clearTimeout(timer) }
  }],
]
/** Calls onTick ~fps times a second from the first tick source that really ticks (see TICK_SOURCES). */
function makeTicker(fps: number, onTick: () => void): Ticker {
  const interval = Math.round(1000 / fps)
  let kind = '', stopped = false, gen = 0, watchdog = 0
  let cleanup: (() => void) | null = null
  const use = (i: number, why = '') => {
    if (stopped) return
    clearTimeout(watchdog)
    try { cleanup?.() } catch { /* ignore */ }
    cleanup = null
    const my = ++gen
    let ticks = 0
    const [name, make] = TICK_SOURCES[i]
    if (why) log(`rec: ${kind} ticker unavailable (${why}) - using the ${name} instead`)
    kind = name
    const next = (w: string) => { if (my === gen && !stopped && i + 1 < TICK_SOURCES.length) use(i + 1, w) }
    try { cleanup = make(() => { if (my !== gen || stopped) return; ticks++; onTick() }, next, interval) } catch (e) { next(String((e as Error)?.message ?? e)); return }
    if (i + 1 < TICK_SOURCES.length) watchdog = window.setTimeout(() => { if (!ticks) next('no tick within 500 ms') }, 500)
  }
  use(0)
  return { kind: () => kind, stop: () => { stopped = true; clearTimeout(watchdog); try { cleanup?.() } catch { /* ignore */ } cleanup = null } }
}

// ------------------------------------------------------------------ session
interface Stroke { tool: 'pen' | 'highlighter'; color: string; pts: number[] }   // pts: x0,y0,x1,y1… normalised 0..1
interface Plan { mime: string }
interface Part { blob: Blob; mime: string }
interface Card { title: string; presenter: string; org: string; app: string; footer: string; primary: string; primaryDark: string; accent: string; logo: HTMLImageElement | null }
interface Session {
  host: Window | null       // window that owns the display capture (pop-out), or null for this window
  screen: MediaStream | null
  mic: MediaStream | null
  audioCtx: AudioContext | null
  audioTrack: MediaStreamTrack | null
  micGain: GainNode | null
  audioDest: MediaStreamAudioDestinationNode | null
  canvas: HTMLCanvasElement | null
  canvasTrack: MediaStreamTrack | null
  screenEl: HTMLVideoElement | null
  output: MediaStream | null
  recorder: MediaRecorder | null
  plans: Plan[]
  attempt: number
  chunks: Blob[]
  bytes: number
  total: number          // bytes produced by all recorders of this recording (health meter)
  mime: string
  ticker: Ticker | null
  watch: number
  acc: number            // ms recorded before the current segment
  segStart: number       // performance.now() when the current segment started (0 while paused)
  thumb?: string
  cancelled: boolean
  finalized: boolean
  width: number
  height: number
  ticks: number
  frames: number
  strokes: Stroke[]
  bookmarks: Bookmark[]
  transcript: TranscriptLine[]
  stopSpeech: (() => void) | null
  watermark: string | null
  bps: number
  parts: Part[]              // finished pieces of this recording (more than one only when a recorder had to be replaced)
  restarts: number
  stopRequested: boolean
  laser: Array<{ x: number; y: number; t: number }>
  card: Card | null          // data for the intro / outro title cards
  intro: boolean
  outro: boolean
  outroStart: number         // performance.now() when the outro card started (0 = not yet)
  view: Rect                 // part of the source that is on the picture right now (eased towards region + zoom)
  dest: Rect                 // where that part sits on the picture (letterboxing), 0..1
  proceed: ((go: boolean) => void) | null    // resolves the "choose the area" / "scheduled start" wait
  autoPause: boolean
  quietSince: number         // performance.now() since when the microphone has been silent (0 = somebody speaks)
  health: { at: number; frames: number; bytes: number; dropped: number }
}
let session: Session | null = null

const videoEl = (stream: MediaStream): HTMLVideoElement => {
  const v = document.createElement('video')
  v.muted = true; v.playsInline = true; v.autoplay = true; v.setAttribute('playsinline', ''); v.srcObject = stream
  void v.play().catch(() => undefined)
  return v
}
const elapsed = (s: Session) => s.acc + (s.segStart ? performance.now() - s.segStart : 0)
const firstFrame = (v: HTMLVideoElement, ms: number) => new Promise<boolean>((resolve) => {
  if (v.videoWidth && v.readyState >= 2) { resolve(true); return }
  const t = setTimeout(() => { cleanup(); resolve(!!v.videoWidth) }, ms)
  const ok = () => { if (v.videoWidth) { cleanup(); resolve(true) } }
  const cleanup = () => { clearTimeout(t); v.removeEventListener('loadeddata', ok); v.removeEventListener('resize', ok); v.removeEventListener('playing', ok) }
  v.addEventListener('loadeddata', ok); v.addEventListener('resize', ok); v.addEventListener('playing', ok)
  void v.play().catch(() => undefined)
})

const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const INTRO_MS = 3000, OUTRO_MS = 3000
const ease = (t: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3)
/** Branded title card (intro / outro), drawn over the live picture. `t` runs 0..1 over the card's three seconds. */
function drawCard(ctx: CanvasRenderingContext2D, W: number, H: number, card: Card, kind: 'intro' | 'outro', t: number) {
  const alpha = kind === 'intro' ? 1 - ease((t - 0.86) / 0.14) : ease(t / 0.12)     // intro fades into the picture, outro fades in over it
  if (alpha <= 0.01) return
  const u = Math.min(W, H) / 100, landscape = W >= H
  ctx.save()
  ctx.globalAlpha = alpha
  const g = ctx.createLinearGradient(0, 0, W, H)
  g.addColorStop(0, card.accent); g.addColorStop(1, '#0d131d')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  // moving brand-colour bands
  const sweep = ease(t / 0.45)
  ctx.fillStyle = card.primary
  ctx.beginPath(); ctx.moveTo(W * (1.02 - 0.34 * sweep), 0); ctx.lineTo(W, 0); ctx.lineTo(W, H); ctx.lineTo(W * (1.18 - 0.34 * sweep), H); ctx.closePath(); ctx.fill()
  ctx.fillStyle = card.primaryDark
  ctx.beginPath(); ctx.moveTo(W * (1.1 - 0.3 * sweep), 0); ctx.lineTo(W, 0); ctx.lineTo(W, H); ctx.lineTo(W * (1.24 - 0.3 * sweep), H); ctx.closePath(); ctx.fill()
  ctx.fillStyle = card.primary
  ctx.fillRect(0, H - u * 1.6, W * ease(t / 0.6), u * 1.6)
  const x = u * (landscape ? 9 : 7), maxW = W * (landscape ? 0.6 : 0.8)
  const line = (text: string, y: number, size: number, weight: number, color: string, delay: number) => {
    if (!text) return
    const k = ease((t - delay) / 0.22)
    ctx.globalAlpha = alpha * k
    ctx.fillStyle = color
    let fs = size
    ctx.font = `${weight} ${fs}px "Segoe UI", system-ui, sans-serif`
    while (fs > size * 0.5 && ctx.measureText(text).width > maxW) { fs -= 2; ctx.font = `${weight} ${fs}px "Segoe UI", system-ui, sans-serif` }
    ctx.fillText(text, x, y + (1 - k) * u * 4, maxW)
  }
  ctx.textBaseline = 'alphabetic'
  let y = H * 0.3
  if (card.logo) {
    const lh = u * 11, lw = Math.min(maxW * 0.5, (lh * card.logo.naturalWidth) / Math.max(1, card.logo.naturalHeight)) || lh
    ctx.globalAlpha = alpha * ease(t / 0.2)
    try { ctx.drawImage(card.logo, x, y - lh, lw, lh) } catch { /* logo not drawable */ }
  } else line([card.org, card.app].filter(Boolean).join(' ').toUpperCase(), y, u * 4, 700, card.primary, 0)
  y += u * 15
  line(kind === 'intro' ? card.title : 'Thank you for watching', y, u * 9, 800, '#ffffff', 0.08)
  // underline grows under the title
  ctx.globalAlpha = alpha
  ctx.fillStyle = card.primary
  ctx.fillRect(x, y + u * 3, u * 22 * ease((t - 0.16) / 0.3), u * 1.1)
  y += u * 12
  line(kind === 'intro' ? card.presenter : card.title, y, u * 4.6, 600, 'rgba(255,255,255,.92)', 0.18)
  y += u * 7
  line(kind === 'intro' ? new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : [card.presenter, card.footer].filter(Boolean).join('  ·  '), y, u * 3.6, 500, 'rgba(255,255,255,.7)', 0.26)
  ctx.restore()
}
/** The brand logo as an image that is safe to draw on the recording canvas (never taints it). */
function loadCardLogo(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!url || !url.startsWith('data:image/')) { resolve(null); return }
    const img = new Image()
    const t = setTimeout(() => resolve(null), 1500)
    img.onerror = () => { clearTimeout(t); resolve(null) }
    img.onload = () => {
      clearTimeout(t)
      try { const c = document.createElement('canvas'); c.width = c.height = 8; const x = c.getContext('2d')!; x.drawImage(img, 0, 0, 8, 8); x.getImageData(0, 0, 1, 1); resolve(img) } catch { resolve(null) }
    }
    img.src = url
  })
}

/** The part of the shared screen that should be on the picture: the chosen region, narrowed by the zoom. */
function targetView(fx: FxState, choosing: boolean): Rect {
  if (choosing) return FULL
  const base = fx.region ?? FULL
  const z = clamp(fx.zoom, 1, 4)
  const w = base.w / z, h = base.h / z
  return { x: clamp(fx.zoomAt.x - w / 2, base.x, base.x + base.w - w), y: clamp(fx.zoomAt.y - h / 2, base.y, base.y + base.h - h), w, h }
}

function draw(s: Session) {
  const c = s.canvas
  const ctx = c?.getContext('2d')
  if (!c || !ctx) return
  const W = c.width, H = c.height
  const fx = fxStore.get()
  const choosing = recorderStore.get().phase === 'region'
  s.frames++
  ctx.fillStyle = '#0b0d14'
  ctx.fillRect(0, 0, W, H)
  // 1. the shared screen: crop (region capture), zoom & pan - eased so the picture glides instead of jumping
  const v = s.screenEl
  if (v && v.videoWidth && v.videoHeight) {
    const t = targetView(fx, choosing), k = 0.2
    const cur = s.view
    s.view = Math.abs(cur.w - t.w) + Math.abs(cur.h - t.h) + Math.abs(cur.x - t.x) + Math.abs(cur.y - t.y) < 0.002 ? t : { x: cur.x + (t.x - cur.x) * k, y: cur.y + (t.y - cur.y) * k, w: cur.w + (t.w - cur.w) * k, h: cur.h + (t.h - cur.h) * k }
    const sx = s.view.x * v.videoWidth, sy = s.view.y * v.videoHeight, sw = Math.max(2, s.view.w * v.videoWidth), sh = Math.max(2, s.view.h * v.videoHeight)
    const scale = Math.min(W / sw, H / sh)
    const dw = sw * scale, dh = sh * scale, dx = (W - dw) / 2, dy = (H - dh) / 2
    ctx.drawImage(v, sx, sy, sw, sh, dx, dy, dw, dh)
    s.dest = { x: dx / W, y: dy / H, w: dw / W, h: dh / H }
    if (choosing) {
      // "Choose the area": the whole screen stays visible, everything outside the chosen rectangle is dimmed.
      const r = fx.region ?? FULL
      const rx = dx + r.x * dw, ry = dy + r.y * dh, rw = r.w * dw, rh = r.h * dh
      ctx.save()
      ctx.fillStyle = 'rgba(6,10,18,.62)'
      ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.rect(rx, ry, rw, rh); ctx.fill('evenodd')
      ctx.strokeStyle = s.card?.primary ?? '#ef7622'; ctx.lineWidth = Math.max(3, H * 0.005); ctx.setLineDash([H * 0.02, H * 0.012]); ctx.strokeRect(rx, ry, rw, rh)
      ctx.restore()
      return
    }
  }
  // 2. spotlight: everything except the movable shape is dimmed
  if (fx.spot.on) {
    const cx = fx.spot.x * W, cy = fx.spot.y * H, r = clamp(fx.spot.size, 0.06, 0.6) * H
    ctx.save()
    ctx.fillStyle = 'rgba(4,8,16,.66)'
    ctx.beginPath(); ctx.rect(0, 0, W, H)
    if (fx.spot.shape === 'rect') ctx.roundRect(cx - r * 1.6, cy - r, r * 3.2, r * 2, r * 0.12); else { ctx.moveTo(cx + r, cy); ctx.arc(cx, cy, r, 0, Math.PI * 2) }
    ctx.fill('evenodd')
    ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = Math.max(2, H * 0.003)
    ctx.beginPath()
    if (fx.spot.shape === 'rect') ctx.roundRect(cx - r * 1.6, cy - r, r * 3.2, r * 2, r * 0.12); else ctx.arc(cx, cy, r, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
  }
  // 3. pen / highlighter strokes
  if (s.strokes.length) {
    ctx.save()
    ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    for (const st of s.strokes) {
      if (st.pts.length < 2) continue
      ctx.globalAlpha = st.tool === 'highlighter' ? 0.38 : 1
      ctx.strokeStyle = st.color
      ctx.lineWidth = st.tool === 'highlighter' ? Math.max(14, H * 0.034) : Math.max(3, H * 0.0065)
      ctx.beginPath()
      ctx.moveTo(st.pts[0] * W, st.pts[1] * H)
      if (st.pts.length === 2) ctx.lineTo(st.pts[0] * W + 0.1, st.pts[1] * H)
      for (let i = 2; i < st.pts.length; i += 2) ctx.lineTo(st.pts[i] * W, st.pts[i + 1] * H)
      ctx.stroke()
    }
    ctx.restore()
  }
  // 4. laser pointer: a short fading trail, nothing stays on the picture
  if (s.laser.length) {
    const now = performance.now()
    while (s.laser.length && now - s.laser[0].t > 900) s.laser.shift()
    ctx.save()
    ctx.lineCap = 'round'
    ctx.shadowColor = '#ff2d45'; ctx.shadowBlur = H * 0.02
    for (let i = 1; i < s.laser.length; i++) {
      const a = s.laser[i - 1], b = s.laser[i], k = 1 - (now - b.t) / 900
      if (b.t - a.t > 140) continue
      ctx.globalAlpha = Math.max(0, k) * 0.85
      ctx.strokeStyle = '#ff2d45'
      ctx.lineWidth = Math.max(2, H * 0.009 * k)
      ctx.beginPath(); ctx.moveTo(a.x * W, a.y * H); ctx.lineTo(b.x * W, b.y * H); ctx.stroke()
    }
    const p = s.laser[s.laser.length - 1]
    if (p) { ctx.globalAlpha = Math.max(0, 1 - (now - p.t) / 900); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x * W, p.y * H, Math.max(4, H * 0.008), 0, Math.PI * 2); ctx.fill() }
    ctx.restore()
  }
  // 5. intro / outro cards
  if (s.card && s.recorder) {
    const ms = elapsed(s)
    if (s.outroStart) drawCard(ctx, W, H, s.card, 'outro', (performance.now() - s.outroStart) / OUTRO_MS)
    else if (s.intro && ms < INTRO_MS) { drawCard(ctx, W, H, s.card, 'intro', ms / INTRO_MS); return }
    if (s.outroStart) return
  }
  // 6. watermark
  if (s.watermark) {
    const text = `${s.watermark} · ${stamp(new Date())}`
    const fs = Math.max(13, Math.round(H * 0.022))
    ctx.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`
    ctx.textBaseline = 'middle'
    const tw = ctx.measureText(text).width
    const padX = fs * 0.7, bh = fs * 1.9, m = Math.round(H * 0.025)
    ctx.fillStyle = 'rgba(0,0,0,.45)'
    ctx.beginPath(); ctx.roundRect(m, H - m - bh, tw + padX * 2, bh, bh / 2); ctx.fill()
    ctx.fillStyle = 'rgba(255,255,255,.88)'
    ctx.fillText(text, m + padX, H - m - bh / 2 + 1)
  }
}

// ---- live effects (pointer positions are picture coordinates 0..1, i.e. what the preview shows) ----
/** Picture point -> point on the shared screen. */
function toSource(x: number, y: number): { x: number; y: number } {
  const s = session
  if (!s) return { x, y }
  return { x: clamp(s.view.x + ((x - s.dest.x) / (s.dest.w || 1)) * s.view.w, 0, 1), y: clamp(s.view.y + ((y - s.dest.y) / (s.dest.h || 1)) * s.view.h, 0, 1) }
}
/** Region capture: record only this rectangle (dragged over the preview). null = the whole screen again. */
export function setRegion(r: Rect | null) {
  if (!r) { fxStore.set((f) => ({ ...f, region: null, pick: f.pick === 'region' ? 'off' : f.pick })); log('rec: region capture off (whole screen)'); return }
  const a = toSource(r.x, r.y), b = toSource(r.x + r.w, r.y + r.h)
  const reg = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) }
  if (reg.w < 0.05 || reg.h < 0.05) return
  fxStore.set((f) => ({ ...f, region: reg, zoom: 1, pick: recorderStore.get().phase === 'region' ? 'region' : 'off' }))
  log(`rec: region capture ${Math.round(reg.w * 100)}% x ${Math.round(reg.h * 100)}% of the screen at ${Math.round(reg.x * 100)}%,${Math.round(reg.y * 100)}%`)
}
/** Zoom to `scale` (1 = off) around a point of the preview; without a point the current centre is kept. */
export function zoomTo(scale: number, x?: number, y?: number) {
  const at = x === undefined || y === undefined ? null : toSource(x, y)
  fxStore.set((f) => ({ ...f, zoom: clamp(scale, 1, 4), zoomAt: at ?? f.zoomAt }))
}
/** Pan while zoomed: move the centre by a fraction of the visible part. */
export function panBy(dx: number, dy: number) {
  const s = session
  if (!s) return
  fxStore.set((f) => ({ ...f, zoomAt: { x: clamp(f.zoomAt.x + dx * s.view.w, 0, 1), y: clamp(f.zoomAt.y + dy * s.view.h, 0, 1) } }))
}
export function setSpot(p: Partial<FxState['spot']>) { fxStore.set((f) => ({ ...f, spot: { ...f.spot, ...p } })) }
export function setPick(pick: Pick) { fxStore.set((f) => ({ ...f, pick })); if (pick !== 'off') annotStore.set((a) => ({ ...a, tool: 'off' })) }
/** "Choose the area" / scheduled start: go on with the recording now. */
export function proceedRecording() { session?.proceed?.(true) }

function grabThumb(s: Session): string | undefined {
  try {
    const src = s.canvas
    if (!src) return undefined
    const sw = src.width, sh = src.height
    if (!sw || !sh) return undefined
    const c = document.createElement('canvas')
    c.width = 320; c.height = Math.round((320 * sh) / sw)
    c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
    s.width = sw; s.height = sh
    return c.toDataURL('image/jpeg', 0.72)
  } catch { return undefined }
}

function teardown(s: Session) {
  clearTimeout(s.watch)
  s.ticker?.stop()
  s.stopSpeech?.(); s.stopSpeech = null
  stopStream(s.output); stopStream(s.screen); stopStream(s.mic)
  try { s.canvasTrack?.stop() } catch { /* ignore */ }
  if (s.screenEl) { s.screenEl.pause(); s.screenEl.srcObject = null }
  s.proceed?.(false)
  detachMeter()
  if (s.audioCtx) void s.audioCtx.close().catch(() => undefined)
  annotStore.set((a) => ({ ...a, tool: 'off', count: 0 }))
  fxStore.set(FX0)
  healthStore.set((h) => ({ ...h, level: 'idle' }))
  if (session === s) session = null
}

function fail(s: Session, err: RecError) {
  log(`rec: FAILED - ${err.title}: ${err.message}`)
  teardown(s)
  set({ phase: 'idle', error: err, monitor: null, count: 0, elapsedMs: 0, hasCanvas: false, bookmarks: [] })
}

function ensureCanvas(s: Session, w: number, h: number) {
  if (s.canvas) return
  const c = (s.canvas = document.createElement('canvas'))
  c.width = Math.round(w / 2) * 2; c.height = Math.round(h / 2) * 2
  s.width = c.width; s.height = c.height
  draw(s)
  s.canvasTrack = c.captureStream(30).getVideoTracks()[0]
  try { s.canvasTrack.contentHint = 'detail' } catch { /* optional */ }
  set({ hasCanvas: true })
  log(`rec: canvas compositor ${c.width}x${c.height} @30fps`)
}

/** Moves the chunks of the current recorder into a finished part. */
function closePart(s: Session) {
  if (s.chunks.length) s.parts.push({ blob: new Blob(s.chunks, { type: (s.mime.split(';')[0] || 'video/webm').trim() }), mime: s.mime })
  s.chunks = []; s.bytes = 0
}

/** (Re)starts the MediaRecorder on plan `attempt`. A recorder that stays silent is replaced by the next plan. */
function beginRecorder(s: Session, attempt: number) {
  const plan = s.plans[attempt]
  s.attempt = attempt
  const q = QUALITY[optionsStore.get().quality]
  ensureCanvas(s, q.w, q.h)
  const videoTrack = s.canvasTrack!
  s.output = new MediaStream(s.audioTrack ? [videoTrack, s.audioTrack] : [videoTrack])
  const rec = new MediaRecorder(s.output, { ...(plan.mime ? { mimeType: plan.mime } : {}), videoBitsPerSecond: s.bps, audioBitsPerSecond: 128_000 })
  s.recorder = rec
  s.chunks = []; s.bytes = 0
  const part = s.parts.length + 1
  s.mime = rec.mimeType || plan.mime || 'video/webm'
  const pipeline = `canvas composite, ${s.mime}${s.audioTrack ? ', audio' : ', no audio'}${s.host ? ', display capture owned by the pop-out window' : ''}${part > 1 ? `, part ${part}` : ''}`
  set({ monitor: new MediaStream([videoTrack]), pipeline })
  rec.ondataavailable = (ev) => { if (s.recorder === rec && ev.data && ev.data.size) { if (!s.bytes) log(`rec: first data chunk (${ev.data.size} bytes)`); s.chunks.push(ev.data); s.bytes += ev.data.size; s.total += ev.data.size } }
  const next = (why: string) => {
    if (s.recorder !== rec || s.bytes > 0 || s.finalized) return false
    if (attempt + 1 >= s.plans.length) { log(`rec: ${why} - no further pipeline to try`); return false }
    log(`rec: ${why} - switching to pipeline ${attempt + 2} of ${s.plans.length}`)
    s.recorder = null
    try { rec.stop() } catch { /* already inactive */ }
    if (!s.parts.length) {
      s.acc = 0; s.segStart = performance.now(); s.bookmarks = []; s.transcript = []
      set({ bookmarks: [], elapsedMs: 0 }); captionStore.set({ interim: '', lines: [] })
    }
    try { beginRecorder(s, attempt + 1) } catch (e) { fail(s, { iframe: false, title: 'Could not start recording', message: String((e as Error)?.message ?? e) }) }
    return true
  }
  rec.onerror = (ev) => {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const err = (ev as any).error as DOMException | undefined
    const msg = err ? `${err.name}: ${err.message}` : ev.type
    log(`rec: MediaRecorder error - ${msg} (recorder ${rec.state}, ${s.bytes} bytes in this part, ${Math.round(elapsed(s))} ms)`)
    if (!s.bytes) next(`recorder error (${msg})`)      // with data the recorder stops itself and onstop starts a new part
  }
  rec.onstop = () => {
    if (s.recorder !== rec) return
    const ph = recorderStore.get().phase
    if (s.stopRequested || s.cancelled || (ph !== 'recording' && ph !== 'paused')) { void finalize(s); return }
    // The recorder died in the middle of the recording: keep what it produced and carry on with a new one.
    log(`rec: the recorder stopped by itself after ${s.bytes} bytes (part ${part}) - keeping that part and starting a new recorder`)
    const empty = !s.bytes
    closePart(s)
    if (s.restarts++ < 6) {
      try {
        beginRecorder(s, empty && attempt + 1 < s.plans.length ? attempt + 1 : attempt)
        if (ph === 'paused') s.recorder?.pause()
        if (s.restarts === 1) toast('The browser encoder restarted - the recording continues and the parts are joined when you stop.', 'info')
        return
      } catch (e) { log(`rec: could not start a new recorder - ${String(e)}`) }
    }
    toast('The recorder stopped - keeping what was captured.', 'err')
    s.recorder = null
    void stopRecording()
  }
  rec.start(1000)
  log(`rec: MediaRecorder started (${pipeline}, ${Math.round(s.bps / 1000)} kbps, video track ${videoTrack.readyState}${videoTrack.muted ? ', muted' : ''})`)
  clearTimeout(s.watch)
  s.watch = window.setTimeout(() => {
    if (s.recorder !== rec || s.bytes > 0 || recorderStore.get().phase !== 'recording') return
    try { rec.requestData() } catch { /* ignore */ }
    s.watch = window.setTimeout(() => { if (recorderStore.get().phase === 'recording') next('no data after 4 s') }, 800)
  }, 3200)
}

export interface StartOptions { host?: Window; startAt?: number }
/** Starts a recording with the current options. Must be called from a user gesture (click / key press). */
export async function startRecording(start: StartOptions = {}): Promise<void> {
  const ph = recorderStore.get().phase
  if ((ph !== 'idle' && !(ph === 'popout' && start.host)) || session) return
  const o = optionsStore.get()
  const st = settingsStore.get()
  if (st.requireConsent && !consentStore.get()) { nudgeConsent(); return }
  if (!canScreen) {
    set({ error: { iframe: false, title: 'Screen recording needs a computer', message: 'This device or browser cannot share its screen. Open the app in Microsoft Edge or Chrome on a Windows PC or a Mac to record. Your library and the player work here.' } })
    return
  }
  const q = QUALITY[o.quality]
  stopPreview()
  const watermark = engineOverrides.watermarkName !== undefined ? engineOverrides.watermarkName : st.watermark ? watermarkText(displayUser().name) : null
  const s: Session = {
    host: start.host ?? null, screen: null, mic: null, audioCtx: null, audioTrack: null, micGain: null, audioDest: null, canvas: null, canvasTrack: null, screenEl: null,
    output: null, recorder: null, plans: [], attempt: 0, chunks: [], bytes: 0, total: 0, mime: '', ticker: null, watch: 0, acc: 0, segStart: 0, cancelled: false, finalized: false, width: q.w, height: q.h, ticks: 0, frames: 0,
    strokes: [], bookmarks: [], transcript: [], stopSpeech: null, watermark, bps: q.bps,
    parts: [], restarts: 0, stopRequested: false, laser: [], card: null, intro: o.introCard, outro: o.outroCard, outroStart: 0,
    view: FULL, dest: FULL, proceed: null, autoPause: o.autoPause && o.micOn, quietSince: 0, health: { at: 0, frames: 0, bytes: 0, dropped: 0 },
  }
  session = s
  captionStore.set({ interim: '', lines: [] })
  fxStore.set(FX0)
  healthStore.set({ fps: 0, kbps: 0, dropped: 0, level: 'idle' })
  set({ phase: 'starting', error: null, result: null, elapsedMs: 0, count: 0, micMuted: false, hasMic: false, hasCanvas: false, bookmarks: [], pipeline: '', startAt: 0, autoPaused: false })
  log(`rec: start requested - screen, ${q.w}x${q.h}, mic ${o.micOn ? `on (noise suppression ${o.noiseSuppression ? 'on' : 'off'}, echo cancellation ${o.echoCancellation ? 'on' : 'off'})` : 'off'}, system audio ${o.systemAudio ? 'on' : 'off'}, watermark ${watermark ? 'on' : 'off'}, region ${o.region ? 'chosen first' : 'whole screen'}, auto-pause ${s.autoPause ? 'on' : 'off'}${start.startAt ? `, scheduled for ${new Date(start.startAt).toLocaleTimeString()}` : ''}, iframe ${inIframe}, display-capture policy ${String(policyAllows('display-capture'))}${start.host ? ', capture via pop-out window' : ''}`)

  // 1. capture
  try {
    const md = (start.host ?? window).navigator.mediaDevices
    if (!md?.getDisplayMedia) throw new DOMException('Screen capture is not available in this browser', 'NotSupportedError')
    s.screen = await md.getDisplayMedia({ video: { width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: 30 } }, audio: o.systemAudio })
    const t = s.screen.getVideoTracks()[0]
    try { if (t) t.contentHint = 'detail' } catch { /* optional */ }
    const ts = t?.getSettings() ?? {}
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    log(`rec: display capture granted - ${(ts as any).displaySurface ?? 'surface'} ${ts.width}x${ts.height}, track ${t?.readyState}, system audio ${s.screen.getAudioTracks().length ? 'yes' : 'no'}`)
  } catch (e) {
    if (s.cancelled) { teardown(s); return }
    const err = friendly(e, 'screen')
    if (err.popout && policyAllows('display-capture') !== true && /polic|disallowed|not allowed by the user agent/i.test(String((e as Error)?.message))) screenBlockedStore.set(true)
    fail(s, err); return
  }
  // The user pressed "Stop sharing" in the browser bar or closed the pop-out. Attached at once, so that it is also
  // noticed while the microphone prompt is open or the first frame is awaited.
  s.screen.getVideoTracks()[0]?.addEventListener('ended', () => {
    if (session !== s) return
    log('rec: Screen sharing track ended')
    const p = recorderStore.get().phase
    if (p === 'recording' || p === 'paused') { toast('Screen sharing ended - recording stopped and kept.', 'info'); void stopRecording() }
    else if (p === 'starting' || p === 'countdown' || p === 'region' || p === 'armed') stoppedBeforeStart('sharing stopped')
  })
  // The microphone must never hold the recording back: an unanswered permission prompt is waited for 6 s at most,
  // then recording starts and the microphone joins as soon as it is allowed.
  let micPending = false
  if (o.micOn && canMic) {
    const micFail = (e: unknown) => { const f = friendly(e, 'microphone'); toast(`Recording without microphone - ${f.title.toLowerCase()}. ${f.message}`, 'err') }
    const asked = getMic(o.micId)
    const first = await Promise.race([asked.then((m) => ({ m }), (e: unknown) => ({ e })), new Promise<null>((r) => setTimeout(() => r(null), 6000))])
    if (first === null) {
      micPending = true
      log('rec: the microphone prompt was not answered within 6 s - starting without waiting for it')
      toast('Recording starts without waiting for the microphone. Allow the microphone prompt to add your voice.', 'info')
      asked.then((m) => {
        if (session !== s || s.finalized || s.cancelled || !s.audioCtx || !s.audioDest) { m.getTracks().forEach((t) => t.stop()); return }
        s.mic = m
        const src = s.audioCtx.createMediaStreamSource(m)
        s.micGain = s.audioCtx.createGain()
        src.connect(s.micGain).connect(s.audioDest)
        attachMeter(m, s.audioCtx, src)
        set({ hasMic: true })
        log('rec: microphone joined the running recording')
      }, (e: unknown) => { if (session === s && !s.finalized) micFail(e) })
    } else if ('m' in first) { s.mic = first.m; log('rec: microphone granted') }
    else micFail(first.e)
  }
  if (s.cancelled) { teardown(s); return }
  void refreshDevices()

  try {
    // 2. audio: mic (+ meter, + live mute) and system/tab audio mixed into one track
    const sysAudio = s.screen.getAudioTracks().length ? s.screen : null
    if (s.mic || sysAudio || micPending) {
      const ac = (s.audioCtx = new AudioContext())
      if (ac.state === 'suspended') await ac.resume().catch(() => undefined)
      const dest = (s.audioDest = ac.createMediaStreamDestination())
      if (s.mic) {
        const src = ac.createMediaStreamSource(s.mic)
        s.micGain = ac.createGain()
        src.connect(s.micGain).connect(dest)
        attachMeter(s.mic, ac, src)
      }
      if (sysAudio) ac.createMediaStreamSource(new MediaStream(sysAudio.getAudioTracks())).connect(dest)
      s.audioTrack = dest.stream.getAudioTracks()[0] ?? null
      log(`rec: audio mix ready (${[s.mic ? 'microphone' : '', sysAudio ? 'system audio' : ''].filter(Boolean).join(' + ')}, context ${ac.state})`)
    }
    if (!s.mic) s.autoPause = false

    // 3. the screen: wait until it really delivers frames before anything is recorded
    s.screenEl = videoEl(s.screen)
    const ok = await firstFrame(s.screenEl, 4000)
    log(`rec: screen source ${ok ? `delivers frames (${s.screenEl.videoWidth}x${s.screenEl.videoHeight})` : 'has NOT delivered a frame after 4 s'}`)
    if (s.cancelled || session !== s) return

    const bc = brandColors(), b = brandStore.get()
    s.card = {
      title: o.cardTitle.trim() || 'Recording', presenter: engineOverrides.presenter ?? displayUser().name, org: orgName(), app: appName(), footer: b.packaged.footerText,
      primary: bc?.primary ?? '#ef7622', primaryDark: bc?.primaryDark ?? '#c85a0e', accent: bc?.accent ?? '#1f2b3d', logo: s.intro || s.outro ? await loadCardLogo(b.logo) : null,
    }
    // Display capture never reaches the encoder directly: it is always drawn onto the fixed-size canvas.
    s.plans = MIME_CANDIDATES.filter(supportsMime).slice(0, 3).map((mime) => ({ mime }))
    if (!s.plans.length) s.plans = [{ mime: '' }]
    ensureCanvas(s, q.w, q.h)


    // 4. one ticker drives compositing, the timer, the health meter, auto-pause, the auto-stop and the thumbnail - also in background tabs
    s.ticker = makeTicker(30, () => {
      if (session !== s) return
      draw(s)
      if (++s.ticks % 6 !== 0) return
      const p = recorderStore.get().phase
      if (p !== 'recording' && p !== 'paused') return
      const ms = elapsed(s), now = performance.now()
      set({ elapsedMs: ms })
      if (!s.thumb && ms > (s.intro ? INTRO_MS + 600 : 900)) s.thumb = grabThumb(s)
      // health: frames drawn and bytes produced over the last second
      if (p === 'recording' && now - s.health.at >= 1000) {
        const dt = (now - s.health.at) / 1000
        if (s.health.at) {
          const fps = (s.frames - s.health.frames) / dt, kbps = ((s.total - s.health.bytes) * 8) / dt / 1000
          s.health.dropped += Math.max(0, Math.round(30 * dt - (s.frames - s.health.frames)))
          healthStore.set({ fps: Math.round(fps), kbps: Math.round(kbps), dropped: s.health.dropped, level: fps >= 24 && (kbps > 40 || ms < 4000) ? 'good' : fps >= 14 ? 'fair' : 'poor' })
        }
        s.health.at = now; s.health.frames = s.frames; s.health.bytes = s.total
      }
      // auto-pause on silence: pause after 4 s without a voice, resume as soon as somebody speaks again
      if (s.autoPause && !recorderStore.get().micMuted && !s.outroStart && ms > (s.intro ? INTRO_MS : 0) + 1500) {
        const lvl = getMicLevel()
        if (p === 'recording') {
          if (lvl > 0.05) s.quietSince = 0
          else if (!s.quietSince) s.quietSince = now
          else if (now - s.quietSince > 4000) { s.quietSince = 0; togglePause(true); log('rec: auto-paused (silence)') }
        } else if (recorderStore.get().autoPaused && lvl > 0.09) { togglePause(true); log('rec: auto-resumed (voice)') }
      }
      const max = settingsStore.get().maxMinutes
      if (max > 0 && ms >= max * 60_000 && p === 'recording') { toast(`Maximum length of ${max} min reached - recording stopped.`, 'info'); void stopRecording() }
    })
    set({ monitor: new MediaStream([s.canvasTrack!]), hasMic: !!s.mic })

    // 5. optional waits: choose the area first, scheduled start, countdown
    const wait = (phase: 'armed', until = 0) => new Promise<boolean>((resolve) => {
      let timer = 0
      s.proceed = (go) => { clearInterval(timer); s.proceed = null; resolve(go) }
      set({ phase, startAt: until })
      if (until) timer = window.setInterval(() => { if (Date.now() >= until) s.proceed?.(true); else set({ count: Math.ceil((until - Date.now()) / 1000) }) }, 250)
    })
    // "Area" NEVER holds the recording back (v2.0.0 waited here for a rectangle; a user who did not draw one and then
    // pressed "Stop sharing" ended with nothing). The whole screen is recorded from the start; the area tool is simply ready.
    if (start.startAt && start.startAt > Date.now() + 1500) {
      set({ count: Math.ceil((start.startAt - Date.now()) / 1000) })
      if (!(await wait('armed', start.startAt)) || s.cancelled || session !== s) return
    }
    if (st.countdown) {
      for (let n = 3; n >= 1; n--) {
        set({ phase: 'countdown', count: n })
        await new Promise((r) => setTimeout(r, 1000))
        if (s.cancelled || session !== s) return
      }
    }

    // 6. record
    if (s.screen.getVideoTracks()[0]?.readyState === 'ended') { stoppedBeforeStart('sharing stopped'); return }
    beginRecorder(s, 0)
    s.segStart = performance.now()
    log(`rec: recording (ticker: ${s.ticker.kind()})`)
    set({ phase: 'recording', count: 0, startAt: 0 })
    if (o.region) { fxStore.set((f) => ({ ...f, pick: 'region' })); log('rec: area tool ready (recording the whole screen until an area is drawn)') }
    if (o.captions && speechSupported && s.mic) {
      let warned = false
      s.stopSpeech = startSpeech(
        (text) => { if (session !== s || recorderStore.get().phase !== 'recording') return; s.transcript.push({ t: Math.max(0, Math.round(elapsed(s)) - 1500), text }); captionStore.set({ interim: '', lines: [...s.transcript] }) },
        (interim) => { if (session === s) captionStore.set((c) => ({ ...c, interim })) },
        (why) => { if (!warned) { warned = true; toast(`Live captions are not available (${why}). The recording continues without a transcript.`, 'info') } },
      )
      log('rec: live captions started')
    }
  } catch (e) {
    fail(s, { iframe: false, title: 'Could not start recording', message: String((e as Error)?.message ?? e) })
  }
}

const looksLikeVideo = async (blob: Blob): Promise<string> => {
  try {
    const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
    if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'WebM header present'
    if (String.fromCharCode(b[4], b[5], b[6], b[7]) === 'ftyp') return 'MP4 header present'
    return 'unknown container header'
  } catch { return 'header not readable' }
}
async function finalize(s: Session) {
  if (s.finalized) return
  s.finalized = true
  const durationMs = Math.round(elapsed(s))
  if (!s.thumb) s.thumb = grabThumb(s)
  closePart(s)
  const parts = s.parts.filter((p) => p.blob.size)
  const bytes = parts.reduce((n, p) => n + p.blob.size, 0)
  const width = s.width, height = s.height, thumb = s.thumb, bps = s.bps
  const vt = s.output?.getVideoTracks()[0]
  const diag = `pipeline ${s.attempt + 1}/${s.plans.length} (${recorderStore.get().pipeline}), ${parts.length} part${parts.length === 1 ? '' : 's'}, ${bytes} bytes, ${s.frames} frames drawn, ticker ${s.ticker?.kind() ?? 'n/a'}, video track ${vt ? `${vt.readyState}${vt.muted ? ' muted' : ''}` : 'missing'}, window ${document.hidden ? 'hidden' : 'visible'}, measured ${durationMs} ms`
  const bookmarks = s.bookmarks.slice().sort((a, b) => a.t - b.t), transcript = s.transcript.slice()
  teardown(s)
  consentStore.set(false)
  const back = (error: RecError | null) => set({ phase: 'idle', monitor: null, elapsedMs: 0, hasCanvas: false, bookmarks: [], error })
  if (s.cancelled) { log('rec: cancelled - nothing kept'); back(null); return }
  log(`rec: stopped - ${diag}`)
  if (!bytes) {
    back({ iframe: false, title: 'Nothing was recorded', message: `The recorder produced no data, so nothing was saved. Reason: ${vt && vt.readyState === 'ended' && durationMs < 1500 ? 'the shared screen ended right after it started' : vt?.muted ? 'the shared source delivered no frames (it may be minimised or protected)' : 'the browser encoder returned no video'}. Try again and pick "Entire screen" or another window. Technical details: ${diag}.` })
    return
  }
  let blob = parts[0].blob, base = blob.type || 'video/webm', finalMs = durationMs
  if (parts.length > 1) {
    // A recorder was replaced mid-recording: play the parts back once and encode them into one file.
    try {
      log(`rec: joining ${parts.length} parts`)
      const j = await joinVideos(parts.map((p) => p.blob), bps)
      blob = j.blob; base = j.mime; finalMs = j.durationMs
    } catch (e) {
      const big = parts.reduce((a, p) => (p.blob.size > a.blob.size ? p : a))
      blob = big.blob; base = blob.type || base
      log(`rec: the parts could not be joined (${String((e as Error)?.message ?? e)}) - keeping the largest part (${blob.size} of ${bytes} bytes)`)
      toast('The recording was captured in several parts that could not be joined - the longest part is kept.', 'err')
    }
  }
  if (/webm/.test(base)) blob = await fixWebmDuration(blob, finalMs)       // MediaRecorder WebM has no duration: players cannot seek without it
  let info = await probeVideo(blob, 6000)
  if (!info.width && !info.durationMs) { await new Promise((r) => setTimeout(r, 500)); info = await probeVideo(blob, 3000) }
  const unverified = !info.width && !info.durationMs
  if (finalMs <= 200 && info.durationMs) finalMs = info.durationMs
  if (!unverified && finalMs < 300) { back({ iframe: false, title: 'The recording is too short', message: `Only ${finalMs} ms were captured. Keep the recording running for at least a second. Technical details: ${diag}.` }); return }
  const detail = unverified ? `${await looksLikeVideo(blob)}; ${diag}` : undefined
  if (unverified) log(`rec: this window could not verify the result (${detail}) - it is kept for review: Save anyway / Download raw file`)
  else log(`rec: result OK - ${Math.round(finalMs / 1000)} s, ${blob.size} bytes, ${base}, decodes as ${info.width}x${info.height}`)
  set({ phase: 'review', monitor: null, hasCanvas: false, elapsedMs: finalMs, result: { blob, mime: base, ext: /mp4/.test(base) ? 'mp4' : 'webm', durationMs: finalMs, thumb: thumb ?? info.thumb, width: width || info.width, height: height || info.height, createdAt: new Date().toISOString(), bookmarks, transcript, unverified, detail } })
}
/** Checks an unverified result again (for example once the window is visible, or in the main window after a pop-out capture). */
export async function reverifyResult(): Promise<boolean> {
  const r = recorderStore.get().result
  if (!r?.unverified) return !!r
  const info = await probeVideo(r.blob)
  if (!info.width && !info.durationMs) return false
  if (recorderStore.get().result !== r) return false
  log(`rec: the result was verified after all - decodes as ${info.width}x${info.height}, ${info.durationMs} ms`)
  set({ result: { ...r, unverified: false, detail: undefined, thumb: r.thumb ?? info.thumb, width: r.width || info.width, height: r.height || info.height, durationMs: r.durationMs || info.durationMs } })
  return true
}

export function togglePause(auto = false) {
  const s = session
  const ph = recorderStore.get().phase
  if (!s?.recorder) return
  if (ph === 'recording') {
    s.recorder.pause()
    s.acc += performance.now() - s.segStart; s.segStart = 0
    set({ phase: 'paused', elapsedMs: s.acc, autoPaused: auto })
    if (!auto) log('rec: paused')
  } else if (ph === 'paused') {
    s.recorder.resume()
    s.segStart = performance.now()
    s.quietSince = 0
    set({ phase: 'recording', autoPaused: false })
    if (!auto) log('rec: resumed')
  }
}

export async function stopRecording(): Promise<void> {
  const s = session
  const ph = recorderStore.get().phase
  if (!s || (ph !== 'recording' && ph !== 'paused')) return
  // Outro card: keep recording three more seconds with the card on the picture (a second Stop skips it).
  if (s.outro && s.card && s.canvas && !s.outroStart && ph === 'recording' && s.recorder?.state === 'recording') {
    s.outroStart = performance.now()
    log('rec: stop requested - adding the outro card first')
    window.setTimeout(() => { if (session === s && !s.stopRequested) void stopRecording() }, OUTRO_MS)
    return
  }
  s.stopRequested = true
  if (s.segStart) { s.acc += performance.now() - s.segStart; s.segStart = 0 }
  if (!s.thumb) s.thumb = grabThumb(s)
  clearTimeout(s.watch)
  set({ phase: 'stopping', elapsedMs: s.acc })
  const rec = s.recorder
  log(`rec: stop requested (${s.bytes} bytes so far, recorder ${rec?.state ?? 'none'})`)
  try {
    if (rec && rec.state !== 'inactive') {
      try { rec.requestData() } catch { /* flushes the last chunk where supported */ }
      rec.stop()                                           // fires dataavailable (final chunk) and then stop -> finalize
      window.setTimeout(() => { if (!s.finalized) { log('rec: no stop event after 5 s - finishing with what arrived'); void finalize(s) } }, 5000)
    } else void finalize(s)
  } catch { void finalize(s) }
}

/** Sharing ended (or the capture window closed) before the recorder began: say so - never end silently. */
export function stoppedBeforeStart(why: string) {
  const s = session
  const ph = recorderStore.get().phase
  if (!s || s.cancelled) return
  s.cancelled = true
  const waiting = ph === 'armed' ? ' It was still waiting for the scheduled start time.' : ph === 'countdown' ? ' The countdown had not finished yet.' : ''
  fail(s, { iframe: false, title: 'Nothing was recorded', message: `Nothing was recorded because sharing stopped before recording began (${why}).${waiting} Press Start again, choose the screen and keep sharing until you press Stop.` })
}

/** Abort while starting / counting down (nothing is kept). */
export function cancelRecording() {
  const s = session
  if (!s) { if (recorderStore.get().phase === 'starting') set({ phase: 'idle' }); return }
  s.cancelled = true
  const ph = recorderStore.get().phase
  if (ph === 'recording' || ph === 'paused') { try { s.recorder?.stop() } catch { void finalize(s) } return }
  log('rec: cancelled before recording started')
  teardown(s)
  set({ phase: 'idle', monitor: null, count: 0, elapsedMs: 0, hasCanvas: false, startAt: 0 })
}

export function toggleMic() {
  const s = session
  if (!s?.micGain) return
  const muted = !recorderStore.get().micMuted
  s.micGain.gain.value = muted ? 0 : 1
  set({ micMuted: muted })
}

// ---- bookmarks ----
export function addBookmark(label = ''): number {
  const s = session
  const ph = recorderStore.get().phase
  if (!s || (ph !== 'recording' && ph !== 'paused')) return -1
  s.bookmarks.push({ t: Math.round(elapsed(s)), label })
  set({ bookmarks: [...s.bookmarks] })
  return s.bookmarks.length - 1
}
export function editBookmark(i: number, label: string | null) {
  const s = session
  if (!s || !s.bookmarks[i]) return
  if (label === null) s.bookmarks.splice(i, 1); else s.bookmarks[i] = { ...s.bookmarks[i], label }
  set({ bookmarks: [...s.bookmarks] })
}

// ---- drawing (coordinates normalised to the recorded picture, 0..1) ----
export function laserMove(x: number, y: number) {
  const s = session
  if (!s?.canvas || annotStore.get().tool !== 'laser') return
  s.laser.push({ x, y, t: performance.now() })
  if (s.laser.length > 200) s.laser.splice(0, s.laser.length - 200)
}
export function strokeStart(x: number, y: number) {
  const s = session; const a = annotStore.get()
  if (!s?.canvas || a.tool === 'off' || fxStore.get().pick !== 'off') return
  if (a.tool === 'laser') { laserMove(x, y); return }
  s.strokes.push({ tool: a.tool, color: a.color, pts: [x, y] })
  annotStore.set({ ...a, count: s.strokes.length })
}
export function strokeMove(x: number, y: number) { if (annotStore.get().tool === 'laser') { laserMove(x, y); return } const st = session?.strokes[session.strokes.length - 1]; if (st && st.pts.length < 4000) st.pts.push(x, y) }
export function undoStroke() { const s = session; if (!s) return; s.strokes.pop(); annotStore.set((a) => ({ ...a, count: s.strokes.length })) }
export function clearStrokes() { const s = session; if (!s) return; s.strokes = []; annotStore.set((a) => ({ ...a, count: 0 })) }
/** Size of the recorded picture (for mapping pointer positions). */
export const pictureSize = () => (session ? { w: session.width, h: session.height } : { w: 16, h: 9 })

/** Reads duration, size and a thumbnail (from a seeked frame) of a video file. Never throws: unknown values stay 0 / undefined. */
export async function probeVideo(blob: Blob, metaMs = 10_000): Promise<{ durationMs: number; width: number; height: number; thumb?: string }> {
  const v = document.createElement('video')
  v.muted = true; v.playsInline = true; v.autoplay = false; v.preload = 'auto'
  let release = () => { /* nothing loaded yet */ }
  const once = (ev: string, ms: number) => new Promise<boolean>((r) => { const t = setTimeout(() => r(false), ms); v.addEventListener(ev, () => { clearTimeout(t); r(true) }, { once: true }); v.addEventListener('error', () => { clearTimeout(t); r(false) }, { once: true }) })
  try {
    const loaded = await loadVideo(v, blob, metaMs)      // blob: URL, or a data: URL where the page policy blocks blob: media
    release = loaded.release
    if (!loaded.ok) return { durationMs: 0, width: 0, height: 0 }
    if (!Number.isFinite(v.duration)) { const s = once('seeked', 5000); v.currentTime = 1e101; await s }   // MediaRecorder WebM: duration is only known after a far seek
    const duration = Number.isFinite(v.duration) ? v.duration : v.currentTime || 0
    const seeked = once('seeked', 6000)
    v.currentTime = Math.min(1, duration / 2)
    await seeked
    if (v.readyState < 2) await once('loadeddata', 3000)
    let thumb: string | undefined
    if (v.videoWidth && v.videoHeight) {
      try {
        const c = document.createElement('canvas')
        c.width = 320; c.height = Math.max(1, Math.round((320 * v.videoHeight) / v.videoWidth))
        c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
        thumb = c.toDataURL('image/jpeg', 0.72)
      } catch { /* frame not drawable */ }
    }
    return { durationMs: Math.round(duration * 1000), width: v.videoWidth, height: v.videoHeight, thumb }
  } catch { return { durationMs: 0, width: 0, height: 0 } }
  finally { release() }
}


const EXT_MIME: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' }
/** Fallback only: a screen recording made with the system tool (or downloaded from the pop-out window) goes through the same review and save steps. */
export async function importVideo(file: File): Promise<void> {
  if (recorderStore.get().phase !== 'idle') { toast('Finish the current recording first.', 'info'); return }
  const ext = (/\.([a-z0-9]{2,4})$/i.exec(file.name)?.[1] ?? '').toLowerCase()
  const mime = (file.type || EXT_MIME[ext] || '').split(';')[0].trim()
  if (!/^video\//.test(mime)) { toast('That file is not a video.', 'err'); return }
  if (!file.size) { toast('That video is empty (0 bytes) - nothing to import.', 'err'); return }
  stopPreview()
  set({ phase: 'stopping', error: null, result: null, monitor: null, elapsedMs: 0 })
  const info = await probeVideo(file)
  const blob = file.type === mime ? file : file.slice(0, file.size, mime)
  log(`import: ${file.name || 'video'}, ${file.size} bytes, ${mime}, ${Math.round(info.durationMs / 1000)} s, ${info.width}x${info.height}`)
  consentStore.set(false)
  set({ phase: 'review', elapsedMs: info.durationMs, pipeline: 'imported file', result: { blob, mime, ext: ext && EXT_MIME[ext] ? ext : /mp4/.test(mime) ? 'mp4' : 'webm', durationMs: info.durationMs, thumb: info.thumb, width: info.width, height: info.height, bookmarks: [], transcript: [], createdAt: new Date().toISOString() } })
}

/** A finished recording handed over by the capture pop-out window. */
export function acceptResult(r: RecResult, pipeline: string) {
  log(`rec: result received from the pop-out window - ${Math.round(r.durationMs / 1000)} s, ${r.blob.size} bytes, ${r.mime}${r.unverified ? ' (not verified by the pop-out, checking here)' : ''}`)
  if (r.unverified) window.setTimeout(() => void reverifyResult(), 50)
  consentStore.set(false)
  set({ phase: 'review', result: r, elapsedMs: r.durationMs, error: null, monitor: null, pipeline })
}
export const setRecorder = set
/** Replaces the reviewed recording (after trimming). */
export function replaceResult(r: RecResult) { set({ result: r, elapsedMs: r.durationMs }) }

/** Leaves the review screen (after Save or Discard). */
export function clearResult() { set({ phase: 'idle', result: null, elapsedMs: 0, error: null, bookmarks: [] }); captionStore.set({ interim: '', lines: [] }) }
export const clearRecError = () => set({ error: null })

// Closing the tab while recording would lose the take.
window.addEventListener('beforeunload', (e) => {
  const ph = recorderStore.get().phase
  if (ph === 'recording' || ph === 'paused' || ph === 'review') { e.preventDefault(); e.returnValue = '' }
})

/** Opens the app outside the Power Apps host frame (a top-level window is allowed to use the microphone and screen capture). */
export function openStandalone() {
  const w = window.open(window.location.href, '_blank', 'noopener')
  if (!w) toast('The browser blocked the new window. Allow pop-ups for this site and try again.', 'err')
}
