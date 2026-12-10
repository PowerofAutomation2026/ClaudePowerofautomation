/**
 * Recording engine. Lives outside React so a recording keeps running while you browse the app.
 * It also runs inside the capture pop-out window (see popout.ts / CaptureApp.tsx).
 *
 *  - Screen only, no watermark: the display stream is recorded DIRECTLY (no canvas in between).
 *  - Screen + camera, watermark, soft focus or drawing: frames are composited on a canvas and
 *    `canvas.captureStream(30)` is recorded. The draw loop is driven by a Web Worker ticker (keeps running in
 *    background tabs); if the worker is blocked (CSP) or silent for 500 ms it falls back to page timers.
 *  - Microphone and system/tab audio are mixed with WebAudio into one track.
 *  - If a recorder produces no data within a few seconds it is restarted on the next pipeline (canvas, then WebM).
 *  - Every stage writes a `rec:` line to the operation log (Diagnostics).
 */
import { QUALITY, type Bookmark, type Corner, type Mode, type TranscriptLine } from '../types'
import { stamp } from '../lib/format'
import { log } from '../lib/oplog'
import { optionsStore, settingsStore } from '../lib/settings'
import { createStore } from '../lib/store'
import { toast } from '../lib/toast'
import { watermarkText } from '../lib/brand'
import { displayUser } from './identity'
import { speechSupported, startSpeech } from './speech'

export type Phase = 'idle' | 'starting' | 'countdown' | 'recording' | 'paused' | 'stopping' | 'review' | 'popout'
export interface RecError { title: string; message: string; iframe: boolean; popout?: boolean }
export interface RecResult { blob: Blob; mime: string; ext: string; durationMs: number; thumb?: string; width: number; height: number; createdAt: string; bookmarks: Bookmark[]; transcript: TranscriptLine[] }
export interface RecorderState {
  phase: Phase
  count: number
  elapsedMs: number
  error: RecError | null
  micMuted: boolean
  hasMic: boolean
  hasCanvas: boolean            // drawing tools are available
  monitor: MediaStream | null   // live picture of what is being recorded
  result: RecResult | null
  mode: Mode
  bookmarks: Bookmark[]
  pipeline: string              // how the current / last recording was captured (Diagnostics)
}
export const recorderStore = createStore<RecorderState>({ phase: 'idle', count: 0, elapsedMs: 0, error: null, micMuted: false, hasMic: false, hasCanvas: false, monitor: null, result: null, mode: 'both', bookmarks: [], pipeline: '' })
const set = (p: Partial<RecorderState>) => recorderStore.set((s) => ({ ...s, ...p }))

/** Consent tick for the "Require recording consent" setting (per session, reset after each recording). */
export const consentStore = createStore(false)
/** Live captions: the line being spoken and the finished lines so far. */
export const captionStore = createStore<{ interim: string; lines: TranscriptLine[] }>({ interim: '', lines: [] })
/** Drawing tools for the composited picture. */
export type Tool = 'off' | 'pen' | 'highlighter'
export const annotStore = createStore<{ tool: Tool; color: string; count: number }>({ tool: 'off', color: '#ff4d67', count: 0 })
/** Set once screen capture turned out to be blocked by the embedding frame: screen modes then use the pop-out window. */
export const screenBlockedStore = createStore(false)

export interface DeviceState { cams: MediaDeviceInfo[]; mics: MediaDeviceInfo[] }
export const devicesStore = createStore<DeviceState>({ cams: [], mics: [] })
export interface PreviewState { stream: MediaStream | null; error: RecError | null; busy: boolean }
export const previewStore = createStore<PreviewState>({ stream: null, error: null, busy: false })

/** Values the capture pop-out receives from the main app instead of reading them from stores. */
export const engineOverrides: { watermarkName?: string | null } = {}

export const MIME_CANDIDATES = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
const supportsMime = (m: string) => { try { return typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m) } catch { return false } }
export const pickMime = (): string => MIME_CANDIDATES.find(supportsMime) ?? ''

export const inIframe = (() => { try { return window !== window.top } catch { return true } })()
/** What the embedding frame's permissions policy says (Chromium only); null = unknown. */
export function policyAllows(feature: 'camera' | 'microphone' | 'display-capture'): boolean | null {
  try {
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const fp = (document as any).featurePolicy ?? (document as any).permissionsPolicy
    return fp?.allowsFeature ? !!fp.allowsFeature(feature) : null
  } catch { return null }
}
/** Screen capture exists on desktop browsers only; iOS, Android and the Power Apps mobile webviews do not have it. */
export const canScreen = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getDisplayMedia === 'function'
export const canCamera = typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function'
export const isMobile = (() => {
  try {
    const ua = navigator.userAgent
    return /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)   // iPadOS reports itself as a Mac
  } catch { return false }
})()
/** The mode that will really be used: without screen capture everything falls back to the camera. */
export const effectiveMode = (m: Mode): Mode => (canScreen ? m : 'camera')
/** True when the Power Apps host frame does not delegate display-capture: screen recording must happen in a pop-out window. */
export const needsPopout = () => inIframe && canScreen && (policyAllows('display-capture') === false || screenBlockedStore.get())
export const softFocusSupported = (() => { try { return 'filter' in (document.createElement('canvas').getContext('2d') as CanvasRenderingContext2D) } catch { return false } })()
export { speechSupported }

// ------------------------------------------------------------------ friendly errors
type Step = 'screen' | 'camera' | 'microphone'
function friendly(e: unknown, step: Step): RecError {
  const name = (e as DOMException)?.name ?? ''
  const raw = String((e as Error)?.message ?? e)
  const feature = step === 'screen' ? 'display-capture' : step
  const blockedByFrame = inIframe && (policyAllows(feature) === false || /permissions? policy|feature policy|not allowed by the user agent or the platform in the current context/i.test(raw))
  log(`${step} capture failed: ${name} ${raw}`)
  if (blockedByFrame || (inIframe && name === 'SecurityError')) {
    if (step === 'screen') return { iframe: false, popout: true, title: 'Screen recording needs a pop-out window here',
      message: 'This app runs inside the Power Apps frame, which allows the camera and microphone but not screen capture. Record the screen in a small pop-out window instead - the recording comes straight back here for review and saving.' }
    return { iframe: true, title: 'The Power Apps frame is blocking device access',
      message: `This app is running inside the Power Apps host frame, and that frame does not pass ${step} permission through to embedded apps. Open the app in its own window to record.` }
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    if (step === 'screen') return { iframe: false, popout: inIframe, title: 'Screen sharing was not started',
      message: `You closed the share dialog or the browser blocked it. Press Record again and choose a screen, window or tab.${inIframe ? ' If no share dialog appeared at all, the Power Apps host frame is blocking screen capture - use the pop-out window.' : ''}` }
    return { iframe: inIframe, title: `${step === 'camera' ? 'Camera' : 'Microphone'} permission is blocked`,
      message: `Click the camera/lock icon at the left of the address bar, set ${step === 'camera' ? 'Camera' : 'Microphone'} to "Allow", then try again.${inIframe ? ' If the browser never asked, the Power Apps host frame may be blocking device access - open the app in its own window.' : ''}` }
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return { iframe: false, title: step === 'camera' ? 'No camera found' : step === 'microphone' ? 'No microphone found' : 'Nothing to capture',
      message: step === 'camera' ? 'Plug in a camera (or enable it in Windows privacy settings), or switch to Screen mode to record without one.' : step === 'microphone' ? 'Plug in a microphone, or turn the microphone off to record without sound.' : 'The browser reported no capturable screen.' }
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return { iframe: false, title: `The ${step} is busy`, message: `Another app (Teams, Zoom, Camera…) may be using the ${step}. Close it and try again.` }
  }
  if (name === 'NotSupportedError' || name === 'TypeError') {
    return { iframe: inIframe, title: 'Recording is not supported here', message: `This browser or frame cannot capture the ${step}. Use a current Microsoft Edge or Chrome on a desktop.${raw ? ` (${raw})` : ''}` }
  }
  return { iframe: inIframe, title: `Could not start the ${step}`, message: raw || 'Unknown error' }
}

// ------------------------------------------------------------------ devices + setup preview
export async function refreshDevices() {
  try {
    const all = await navigator.mediaDevices.enumerateDevices()
    devicesStore.set({ cams: all.filter((d) => d.kind === 'videoinput' && d.deviceId), mics: all.filter((d) => d.kind === 'audioinput' && d.deviceId) })
  } catch { /* enumerateDevices unavailable */ }
}
try { navigator.mediaDevices?.addEventListener?.('devicechange', () => void refreshDevices()) } catch { /* ignore */ }

const stopStream = (s: MediaStream | null | undefined) => s?.getTracks().forEach((t) => { try { t.stop() } catch { /* ignore */ } })
// Phones choose the camera by facingMode (front / back) and decide the orientation themselves, so no fixed size is forced there.
const camConstraints = (id: string, w: number, h: number): MediaTrackConstraints => isMobile
  ? { facingMode: { ideal: optionsStore.get().facing }, frameRate: { ideal: 30 } }
  : { ...(id ? { deviceId: { exact: id } } : {}), width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } }
const micConstraints = (id: string): MediaTrackConstraints => ({ ...(id ? { deviceId: { exact: id } } : {}), echoCancellation: true, noiseSuppression: true })

async function getCam(id: string, w: number, h: number): Promise<MediaStream> {
  try { return await navigator.mediaDevices.getUserMedia({ video: camConstraints(id, w, h) }) }
  catch (e) { if (id && (e as DOMException)?.name === 'OverconstrainedError') return navigator.mediaDevices.getUserMedia({ video: camConstraints('', w, h) }); throw e }
}
async function getMic(id: string): Promise<MediaStream> {
  try { return await navigator.mediaDevices.getUserMedia({ audio: micConstraints(id) }) }
  catch (e) { if (id && (e as DOMException)?.name === 'OverconstrainedError') return navigator.mediaDevices.getUserMedia({ audio: micConstraints('') }); throw e }
}

let previewMic: MediaStream | null = null
let previewSeq = 0
/** Camera picture + mic meter on the setup screen, before anything is recorded. */
export async function startPreview() {
  const seq = ++previewSeq
  stopPreviewStreams()
  const o = { ...optionsStore.get(), mode: effectiveMode(optionsStore.get().mode) }
  if (!canCamera) { previewStore.set({ stream: null, busy: false, error: { iframe: inIframe, title: 'Live camera access is not available here', message: isMobile ? 'This app view does not expose the camera to web pages. Use "Record with device camera" below - it opens your phone\'s own camera and brings the video back here.' : 'This browser or frame does not expose camera and microphone access. Use Microsoft Edge or Chrome over HTTPS, or import a video file.' } }); return }
  previewStore.set({ stream: null, error: null, busy: true })
  let stream: MediaStream | null = null
  let error: RecError | null = null
  if (o.mode !== 'screen') {
    try { stream = await getCam(o.cameraId, 1280, 720) } catch (e) { error = friendly(e, 'camera') }
  }
  let mic: MediaStream | null = null
  if (o.micOn) {
    try { mic = await getMic(o.micId) } catch (e) { if (!error) error = friendly(e, 'microphone') }
  }
  if (seq !== previewSeq || recorderStore.get().phase !== 'idle') { stopStream(stream); stopStream(mic); return }
  previewMic = mic
  if (mic) attachMeter(mic)
  previewStore.set({ stream, error, busy: false })
  void refreshDevices()
}
function stopPreviewStreams() {
  stopStream(previewStore.get().stream)
  stopStream(previewMic)
  previewMic = null
  if (!session) detachMeter()
}
export function stopPreview() {
  previewSeq++
  stopPreviewStreams()
  previewStore.set({ stream: null, error: null, busy: false })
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
/**
 * Calls onTick ~fps times a second. Preferred: a Web Worker timer (not throttled in background tabs).
 * If the worker cannot be created (CSP blocks blob: workers) or has not ticked after 500 ms, page timers take over.
 */
function makeTicker(fps: number, onTick: () => void): Ticker {
  const interval = Math.round(1000 / fps)
  let kind = 'worker', stopped = false, ticks = 0
  let worker: Worker | null = null, url = '', timer = 0, watchdog = 0
  const fallback = (why: string) => {
    if (stopped || kind !== 'worker') return
    kind = 'page timer'
    log(`rec: worker ticker unavailable (${why}) - using a page timer loop instead`)
    try { worker?.terminate() } catch { /* ignore */ }
    worker = null
    // MessageChannel hop + setTimeout: no 4 ms nesting clamp, and still fires (slower) in background tabs.
    const ch = new MessageChannel()
    ch.port1.onmessage = () => { if (stopped) return; onTick(); timer = window.setTimeout(() => ch.port2.postMessage(0), interval) }
    ch.port2.postMessage(0)
  }
  try {
    const src = `let t=null;onmessage=function(e){if(e.data==='stop'){clearInterval(t);close()}else{clearInterval(t);t=setInterval(function(){postMessage(0)},e.data)}}`
    url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
    worker = new Worker(url)
    worker.onmessage = () => { ticks++; if (!stopped && kind === 'worker') onTick() }
    worker.onerror = (e) => fallback(`worker error: ${e.message || 'blocked'}`)
    worker.postMessage(interval)
    watchdog = window.setTimeout(() => { if (!ticks) fallback('no tick within 500 ms') }, 500)
  } catch (e) { fallback(String((e as Error)?.message ?? e)) }
  return {
    kind: () => kind,
    stop: () => {
      stopped = true
      clearTimeout(watchdog); clearTimeout(timer)
      try { worker?.postMessage('stop'); worker?.terminate() } catch { /* ignore */ }
      if (url) URL.revokeObjectURL(url)
    },
  }
}

// ------------------------------------------------------------------ session
interface Stroke { tool: 'pen' | 'highlighter'; color: string; pts: number[] }   // pts: x0,y0,x1,y1… normalised 0..1
interface Plan { canvas: boolean; mime: string }
interface Session {
  mode: Mode
  host: Window | null       // window that owns the display capture (pop-out), or null for this window
  screen: MediaStream | null
  cam: MediaStream | null
  mic: MediaStream | null
  audioCtx: AudioContext | null
  audioTrack: MediaStreamTrack | null
  micGain: GainNode | null
  canvas: HTMLCanvasElement | null
  canvasTrack: MediaStreamTrack | null
  soft: { a: HTMLCanvasElement; b: HTMLCanvasElement } | null
  screenEl: HTMLVideoElement | null
  camEl: HTMLVideoElement | null
  output: MediaStream | null
  recorder: MediaRecorder | null
  plans: Plan[]
  attempt: number
  chunks: Blob[]
  bytes: number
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
  softFocus: boolean
  bps: number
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

type Src = HTMLVideoElement | HTMLCanvasElement
const dims = (v: Src) => (v instanceof HTMLVideoElement ? [v.videoWidth, v.videoHeight] : [v.width, v.height])
function drawCover(ctx: CanvasRenderingContext2D, v: Src, x: number, y: number, w: number, h: number, mirror = false) {
  const [vw, vh] = dims(v)
  if (!vw || !vh) return
  const scale = Math.max(w / vw, h / vh)
  const sw = w / scale, sh = h / scale
  const sx = (vw - sw) / 2, sy = (vh - sh) / 2
  if (mirror) { ctx.save(); ctx.translate(x + w, y); ctx.scale(-1, 1); ctx.drawImage(v, sx, sy, sw, sh, 0, 0, w, h); ctx.restore() }
  else ctx.drawImage(v, sx, sy, sw, sh, x, y, w, h)
}
function drawContain(ctx: CanvasRenderingContext2D, v: HTMLVideoElement, W: number, H: number) {
  const vw = v.videoWidth, vh = v.videoHeight
  if (!vw || !vh) return
  const scale = Math.min(W / vw, H / vh)
  const w = vw * scale, h = vh * scale
  ctx.drawImage(v, (W - w) / 2, (H - h) / 2, w, h)
}

/** "Soft focus": the centre of the camera picture stays sharp, the edges are blurred. No person segmentation involved. */
function softFrame(s: Session, v: HTMLVideoElement): Src {
  if (!s.softFocus || !softFocusSupported || !v.videoWidth) return v
  const w = Math.min(640, v.videoWidth), h = Math.round((w * v.videoHeight) / v.videoWidth)
  const soft = (s.soft ??= { a: document.createElement('canvas'), b: document.createElement('canvas') })
  for (const c of [soft.a, soft.b]) if (c.width !== w || c.height !== h) { c.width = w; c.height = h }
  const a = soft.a.getContext('2d')!, b = soft.b.getContext('2d')!
  a.filter = `blur(${Math.max(4, Math.round(w / 55))}px)`
  a.drawImage(v, 0, 0, w, h)
  a.filter = 'none'
  b.globalCompositeOperation = 'source-over'
  b.clearRect(0, 0, w, h)
  b.drawImage(v, 0, 0, w, h)
  b.globalCompositeOperation = 'destination-in'
  const g = b.createRadialGradient(w / 2, h * 0.46, Math.min(w, h) * 0.24, w / 2, h * 0.46, Math.min(w, h) * 0.56)
  g.addColorStop(0, 'rgba(0,0,0,1)'); g.addColorStop(1, 'rgba(0,0,0,0)')
  b.fillStyle = g
  b.fillRect(0, 0, w, h)
  a.drawImage(soft.b, 0, 0)
  return soft.a
}

function draw(s: Session) {
  const c = s.canvas
  const ctx = c?.getContext('2d')
  if (!c || !ctx) return
  const corner: Corner = optionsStore.get().corner
  const W = c.width, H = c.height
  s.frames++
  ctx.fillStyle = '#0b0d14'
  ctx.fillRect(0, 0, W, H)
  if (s.screenEl) drawContain(ctx, s.screenEl, W, H)
  else if (s.camEl) drawCover(ctx, softFrame(s, s.camEl), 0, 0, W, H)
  if (s.mode === 'both' && s.camEl && s.camEl.videoWidth) {
    const d = Math.round(H * 0.27), m = Math.round(H * 0.04)
    const x = corner === 'tl' || corner === 'bl' ? m : W - m - d
    const y = corner === 'tl' || corner === 'tr' ? m : H - m - d
    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = d * 0.12; ctx.shadowOffsetY = d * 0.03
    ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.fillStyle = '#111'; ctx.fill()
    ctx.restore()
    ctx.save()
    ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.clip()
    drawCover(ctx, softFrame(s, s.camEl), x, y, d, d, true)
    ctx.restore()
    ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2 - 1.5, 0, Math.PI * 2)
    ctx.lineWidth = Math.max(3, H * 0.005); ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.stroke()
  }
  // pen / highlighter strokes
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
  if (s.watermark) {
    const text = `${s.watermark} · ${stamp(new Date())}`
    const fs = Math.max(13, Math.round(H * 0.022))
    ctx.font = `600 ${fs}px "Segoe UI", system-ui, sans-serif`
    ctx.textBaseline = 'middle'
    const tw = ctx.measureText(text).width
    const padX = fs * 0.7, bh = fs * 1.9, m = Math.round(H * 0.025)
    const right = s.mode === 'both' && corner === 'bl'
    const bx = right ? W - m - tw - padX * 2 : m
    const by = H - m - bh
    ctx.fillStyle = 'rgba(0,0,0,.45)'
    ctx.beginPath(); ctx.roundRect(bx, by, tw + padX * 2, bh, bh / 2); ctx.fill()
    ctx.fillStyle = 'rgba(255,255,255,.88)'
    ctx.fillText(text, bx + padX, by + bh / 2 + 1)
  }
}

function grabThumb(s: Session): string | undefined {
  try {
    const src: HTMLCanvasElement | HTMLVideoElement | null = s.canvas ?? s.screenEl ?? s.camEl
    if (!src) return undefined
    const [sw, sh] = dims(src)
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
  stopStream(s.output); stopStream(s.screen); stopStream(s.cam); stopStream(s.mic)
  try { s.canvasTrack?.stop() } catch { /* ignore */ }
  for (const v of [s.screenEl, s.camEl]) if (v) { v.pause(); v.srcObject = null }
  detachMeter()
  if (s.audioCtx) void s.audioCtx.close().catch(() => undefined)
  annotStore.set((a) => ({ ...a, tool: 'off', count: 0 }))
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
  set({ hasCanvas: true })
  log(`rec: canvas compositor ${c.width}x${c.height} @30fps`)
}

/** (Re)starts the MediaRecorder on plan `attempt`. A recorder that stays silent is replaced by the next plan. */
function beginRecorder(s: Session, attempt: number) {
  const plan = s.plans[attempt]
  s.attempt = attempt
  const q = QUALITY[optionsStore.get().quality]
  if (plan.canvas) ensureCanvas(s, q.w, q.h)
  const raw = (s.screen ?? s.cam)!.getVideoTracks()[0]
  const videoTrack = plan.canvas ? s.canvasTrack! : raw
  s.output = new MediaStream(s.audioTrack ? [videoTrack, s.audioTrack] : [videoTrack])
  const rec = new MediaRecorder(s.output, { ...(plan.mime ? { mimeType: plan.mime } : {}), videoBitsPerSecond: s.bps, audioBitsPerSecond: 128_000 })
  s.recorder = rec
  s.chunks = []; s.bytes = 0
  s.mime = rec.mimeType || plan.mime || 'video/webm'
  const pipeline = `${plan.canvas ? 'canvas composite' : 'direct stream'}, ${s.mime}${s.audioTrack ? ', audio' : ', no audio'}${s.host ? ', display capture owned by the pop-out window' : ''}`
  set({ monitor: new MediaStream([videoTrack]), pipeline })
  rec.ondataavailable = (ev) => { if (s.recorder === rec && ev.data && ev.data.size) { if (!s.bytes) log(`rec: first data chunk (${ev.data.size} bytes)`); s.chunks.push(ev.data); s.bytes += ev.data.size } }
  const next = (why: string) => {
    if (s.recorder !== rec || s.bytes > 0 || s.finalized) return false
    if (attempt + 1 >= s.plans.length) { log(`rec: ${why} - no further pipeline to try`); return false }
    log(`rec: ${why} - switching to pipeline ${attempt + 2} of ${s.plans.length}`)
    s.recorder = null
    try { rec.stop() } catch { /* already inactive */ }
    s.acc = 0; s.segStart = performance.now(); s.bookmarks = []; s.transcript = []
    set({ bookmarks: [], elapsedMs: 0 }); captionStore.set({ interim: '', lines: [] })
    try { beginRecorder(s, attempt + 1) } catch (e) { fail(s, { iframe: false, title: 'Could not start recording', message: String((e as Error)?.message ?? e) }) }
    return true
  }
  rec.onerror = (ev) => {
    const msg = String((ev as ErrorEvent).error ?? ev.type)
    log(`rec: MediaRecorder error - ${msg}`)
    if (!next(`recorder error (${msg})`)) { toast('The recorder reported an error - stopping and keeping what was captured.', 'err'); void stopRecording() }
  }
  rec.onstop = () => { if (s.recorder === rec) void finalize(s) }
  rec.start(1000)
  log(`rec: MediaRecorder started (${pipeline}, ${Math.round(s.bps / 1000)} kbps, video track ${videoTrack.readyState}${videoTrack.muted ? ', muted' : ''})`)
  clearTimeout(s.watch)
  s.watch = window.setTimeout(() => {
    if (s.recorder !== rec || s.bytes > 0 || recorderStore.get().phase !== 'recording') return
    try { rec.requestData() } catch { /* ignore */ }
    s.watch = window.setTimeout(() => { if (recorderStore.get().phase === 'recording') next('no data after 4 s') }, 800)
  }, 3200)
}

export interface StartOptions { host?: Window }
/** Starts a recording with the current options. Must be called from a user gesture (click / key press). */
export async function startRecording(start: StartOptions = {}): Promise<void> {
  const ph = recorderStore.get().phase
  if ((ph !== 'idle' && !(ph === 'popout' && start.host)) || session) return
  const o = { ...optionsStore.get(), mode: effectiveMode(optionsStore.get().mode) }
  const st = settingsStore.get()
  if (st.requireConsent && !consentStore.get()) { toast('Tick the recording-consent box first.', 'info'); return }
  if (!canCamera || typeof MediaRecorder === 'undefined') {
    set({ error: { iframe: inIframe, title: 'Live recording is not supported here', message: isMobile ? 'This app view cannot record directly. Use "Record with device camera" or "Import video" instead - the video goes through the same review, save and upload steps.' : 'This browser does not offer MediaRecorder / media capture. Use a current Microsoft Edge or Chrome over HTTPS, or import a video file.' } })
    return
  }
  const q = QUALITY[o.quality]
  stopPreview()
  const watermark = engineOverrides.watermarkName !== undefined ? engineOverrides.watermarkName : st.watermark ? watermarkText(displayUser().name) : null
  const s: Session = {
    mode: o.mode, host: start.host ?? null, screen: null, cam: null, mic: null, audioCtx: null, audioTrack: null, micGain: null, canvas: null, canvasTrack: null, soft: null, screenEl: null, camEl: null,
    output: null, recorder: null, plans: [], attempt: 0, chunks: [], bytes: 0, mime: '', ticker: null, watch: 0, acc: 0, segStart: 0, cancelled: false, finalized: false, width: q.w, height: q.h, ticks: 0, frames: 0,
    strokes: [], bookmarks: [], transcript: [], stopSpeech: null, watermark, softFocus: o.softFocus && o.mode !== 'screen' && softFocusSupported, bps: q.bps,
  }
  session = s
  captionStore.set({ interim: '', lines: [] })
  set({ phase: 'starting', error: null, result: null, elapsedMs: 0, count: 0, mode: o.mode, micMuted: false, hasMic: false, hasCanvas: false, bookmarks: [], pipeline: '' })
  log(`rec: start requested - mode ${o.mode}, ${q.w}x${q.h}, mic ${o.micOn ? 'on' : 'off'}, system audio ${o.systemAudio ? 'on' : 'off'}, watermark ${watermark ? 'on' : 'off'}, iframe ${inIframe}, display-capture policy ${String(policyAllows('display-capture'))}${start.host ? ', capture via pop-out window' : ''}`)

  // 1. capture
  let step: Step = 'screen'
  try {
    if (o.mode !== 'camera') {
      const md = (start.host ?? window).navigator.mediaDevices
      if (!md?.getDisplayMedia) throw new DOMException('Screen capture is not available in this browser', 'NotSupportedError')
      s.screen = await md.getDisplayMedia({ video: { width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: 30 } }, audio: o.systemAudio })
      const t = s.screen.getVideoTracks()[0]
      const ts = t?.getSettings() ?? {}
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
      log(`rec: display capture granted - ${(ts as any).displaySurface ?? 'surface'} ${ts.width}x${ts.height}, track ${t?.readyState}, system audio ${s.screen.getAudioTracks().length ? 'yes' : 'no'}`)
    }
    if (o.mode !== 'screen') {
      step = 'camera'
      s.cam = o.mode === 'both' ? await getCam(o.cameraId, 640, 480) : await getCam(o.cameraId, q.w, q.h)
      const ts = s.cam.getVideoTracks()[0]?.getSettings() ?? {}
      log(`rec: camera granted - ${ts.width}x${ts.height}`)
    }
  } catch (e) {
    if (s.cancelled) { teardown(s); return }
    const err = friendly(e, step)
    if (step === 'screen' && err.popout && policyAllows('display-capture') !== true && /polic|disallowed|not allowed by the user agent/i.test(String((e as Error)?.message))) screenBlockedStore.set(true)
    fail(s, err); return
  }
  if (o.micOn) {
    try { s.mic = await getMic(o.micId); log('rec: microphone granted') }
    catch (e) { const f = friendly(e, 'microphone'); toast(`Recording without microphone - ${f.title.toLowerCase()}. ${f.message}`, 'err') }
  }
  if (s.cancelled) { teardown(s); return }
  void refreshDevices()

  try {
    // 2. audio: mic (+ meter, + live mute) and system/tab audio mixed into one track
    const sysAudio = s.screen?.getAudioTracks().length ? s.screen : null
    if (s.mic || sysAudio) {
      const ac = (s.audioCtx = new AudioContext())
      if (ac.state === 'suspended') await ac.resume().catch(() => undefined)
      const dest = ac.createMediaStreamDestination()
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

    // 3. video sources: wait until they really deliver frames before anything is recorded
    if (s.screen) s.screenEl = videoEl(s.screen)
    if (s.cam) s.camEl = videoEl(s.cam)
    for (const [name, v] of [['screen', s.screenEl], ['camera', s.camEl]] as const) {
      if (!v) continue
      const ok = await firstFrame(v, 4000)
      log(`rec: ${name} source ${ok ? `delivers frames (${v.videoWidth}x${v.videoHeight})` : 'has NOT delivered a frame after 4 s'}`)
    }
    if (s.cancelled || session !== s) return

    // Screen only without watermark: record the display stream directly. Everything else is composited.
    const needCanvas = o.mode === 'both' || !!watermark || s.softFocus || (o.mode === 'camera' && !isMobile)
    const mimes = MIME_CANDIDATES.filter(supportsMime)
    const pref = mimes[0] ?? ''
    const webm = mimes.find((m) => /webm/.test(m) && m !== pref)
    s.plans = [...(needCanvas ? [] : [{ canvas: false, mime: pref }]), { canvas: true, mime: pref }, ...(webm ? [{ canvas: true, mime: webm }] : [])]
    if (needCanvas) {
      let w = q.w, h = q.h
      if (o.mode === 'camera' && s.camEl?.videoWidth) {
        // Follow the camera's real shape (portrait on a phone held upright) instead of forcing 16:9.
        const v = s.camEl
        const k = Math.min(1, Math.max(q.w, q.h) / Math.max(v.videoWidth, v.videoHeight))
        w = v.videoWidth * k; h = v.videoHeight * k
      }
      ensureCanvas(s, w, h)
    } else {
      const set_ = (s.screen ?? s.cam)!.getVideoTracks()[0].getSettings()
      s.width = set_.width ?? q.w; s.height = set_.height ?? q.h
    }

    // The user pressed "Stop sharing" in the browser bar, closed the pop-out, or the camera was unplugged.
    const onEnded = (what: string) => () => {
      if (session !== s) return
      log(`rec: ${what} track ended`)
      const p = recorderStore.get().phase
      if (p === 'recording' || p === 'paused') { toast(`${what} ended - recording stopped and kept.`, 'info'); void stopRecording() }
      else if (p === 'starting' || p === 'countdown') cancelRecording()
    }
    s.screen?.getVideoTracks()[0]?.addEventListener('ended', onEnded('Screen sharing'))
    s.cam?.getVideoTracks()[0]?.addEventListener('ended', onEnded('The camera'))

    // 4. one ticker drives compositing, the timer, the auto-stop and the thumbnail - also in background tabs
    s.ticker = makeTicker(30, () => {
      if (session !== s) return
      if (s.canvas) draw(s)
      if (++s.ticks % 6 !== 0) return
      const p = recorderStore.get().phase
      if (p !== 'recording' && p !== 'paused') return
      const ms = elapsed(s)
      set({ elapsedMs: ms })
      if (!s.thumb && ms > 900) s.thumb = grabThumb(s)
      const max = settingsStore.get().maxMinutes
      if (max > 0 && ms >= max * 60_000 && p === 'recording') { toast(`Maximum length of ${max} min reached - recording stopped.`, 'info'); void stopRecording() }
    })
    set({ monitor: new MediaStream([s.canvasTrack ?? (s.screen ?? s.cam)!.getVideoTracks()[0]]), hasMic: !!s.mic })

    // 5. countdown
    if (st.countdown) {
      for (let n = 3; n >= 1; n--) {
        set({ phase: 'countdown', count: n })
        await new Promise((r) => setTimeout(r, 1000))
        if (s.cancelled || session !== s) return
      }
    }

    // 6. record
    beginRecorder(s, 0)
    s.segStart = performance.now()
    log(`rec: recording (ticker: ${s.ticker.kind()})`)
    set({ phase: 'recording', count: 0 })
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

async function finalize(s: Session) {
  if (s.finalized) return
  s.finalized = true
  const durationMs = Math.round(elapsed(s))
  if (!s.thumb) s.thumb = grabThumb(s)
  const base = (s.mime.split(';')[0] || 'video/webm').trim()
  const blob = new Blob(s.chunks, { type: base })
  const width = s.width, height = s.height, thumb = s.thumb
  const vt = s.output?.getVideoTracks()[0]
  const diag = `pipeline ${s.attempt + 1}/${s.plans.length} (${recorderStore.get().pipeline}), ${s.chunks.length} chunks, ${blob.size} bytes, ${s.canvas ? `${s.frames} frames drawn, ` : ''}ticker ${s.ticker?.kind() ?? 'n/a'}, video track ${vt ? `${vt.readyState}${vt.muted ? ' muted' : ''}` : 'missing'}, measured ${durationMs} ms`
  const bookmarks = s.bookmarks.slice().sort((a, b) => a.t - b.t), transcript = s.transcript.slice()
  teardown(s)
  consentStore.set(false)
  const back = (error: RecError | null) => set({ phase: 'idle', monitor: null, elapsedMs: 0, hasCanvas: false, bookmarks: [], error })
  if (s.cancelled) { log('rec: cancelled - nothing kept'); back(null); return }
  log(`rec: stopped - ${diag}`)
  if (!blob.size) {
    back({ iframe: false, title: 'Nothing was recorded', message: `The recorder produced no data, so nothing was saved. Reason: ${vt && vt.readyState === 'ended' && durationMs < 1500 ? 'the shared screen or camera ended right after it started' : vt?.muted ? 'the shared source delivered no frames (it may be minimised or protected)' : 'the browser encoder returned no video'}. Try again${s.mode !== 'camera' ? ', pick "Entire screen" or another window' : ''}. Technical details: ${diag}.` })
    return
  }
  const info = await probeVideo(blob)
  if (!info.width && !info.durationMs) {
    log('rec: the result does not decode as a video')
    back({ iframe: false, title: 'The recording is not playable', message: `The browser produced ${blob.size} bytes that do not decode as a video, so nothing was saved. Try again with another quality preset. Technical details: ${diag}.` })
    return
  }
  const finalMs = durationMs > 200 ? durationMs : info.durationMs
  if (finalMs < 300) { back({ iframe: false, title: 'The recording is too short', message: `Only ${finalMs} ms were captured. Keep the recording running for at least a second. Technical details: ${diag}.` }); return }
  log(`rec: result OK - ${Math.round(finalMs / 1000)} s, ${blob.size} bytes, ${base}, decodes as ${info.width}x${info.height}`)
  set({ phase: 'review', monitor: null, hasCanvas: false, elapsedMs: finalMs, result: { blob, mime: base, ext: /mp4/.test(base) ? 'mp4' : 'webm', durationMs: finalMs, thumb: thumb ?? info.thumb, width: width || info.width, height: height || info.height, createdAt: new Date().toISOString(), bookmarks, transcript } })
}

export function togglePause() {
  const s = session
  const ph = recorderStore.get().phase
  if (!s?.recorder) return
  if (ph === 'recording') {
    s.recorder.pause()
    s.acc += performance.now() - s.segStart; s.segStart = 0
    set({ phase: 'paused', elapsedMs: s.acc })
    log('rec: paused')
  } else if (ph === 'paused') {
    s.recorder.resume()
    s.segStart = performance.now()
    set({ phase: 'recording' })
    log('rec: resumed')
  }
}

export async function stopRecording(): Promise<void> {
  const s = session
  const ph = recorderStore.get().phase
  if (!s || (ph !== 'recording' && ph !== 'paused')) return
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

/** Abort while starting / counting down (nothing is kept). */
export function cancelRecording() {
  const s = session
  if (!s) { if (recorderStore.get().phase === 'starting') set({ phase: 'idle' }); return }
  s.cancelled = true
  const ph = recorderStore.get().phase
  if (ph === 'recording' || ph === 'paused') { try { s.recorder?.stop() } catch { void finalize(s) } return }
  log('rec: cancelled before recording started')
  teardown(s)
  set({ phase: 'idle', monitor: null, count: 0, elapsedMs: 0, hasCanvas: false })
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
export function strokeStart(x: number, y: number) {
  const s = session; const a = annotStore.get()
  if (!s?.canvas || a.tool === 'off') return
  s.strokes.push({ tool: a.tool, color: a.color, pts: [x, y] })
  annotStore.set({ ...a, count: s.strokes.length })
}
export function strokeMove(x: number, y: number) { const st = session?.strokes[session.strokes.length - 1]; if (st && st.pts.length < 4000) st.pts.push(x, y) }
export function undoStroke() { const s = session; if (!s) return; s.strokes.pop(); annotStore.set((a) => ({ ...a, count: s.strokes.length })) }
export function clearStrokes() { const s = session; if (!s) return; s.strokes = []; annotStore.set((a) => ({ ...a, count: 0 })) }
/** Size of the recorded picture (for mapping pointer positions). */
export const pictureSize = () => (session ? { w: session.width, h: session.height } : { w: 16, h: 9 })

// ------------------------------------------------------------------ import / device camera fallback
const EXT_MIME: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', '3gp': 'video/3gpp', avi: 'video/x-msvideo' }

/** Reads duration, size and a thumbnail (from a seeked frame) of a video file. Never throws: unknown values stay 0 / undefined. */
export async function probeVideo(blob: Blob): Promise<{ durationMs: number; width: number; height: number; thumb?: string }> {
  const url = URL.createObjectURL(blob)
  const v = document.createElement('video')
  v.muted = true; v.playsInline = true; v.autoplay = false; v.preload = 'auto'
  const once = (ev: string, ms: number) => new Promise<boolean>((r) => { const t = setTimeout(() => r(false), ms); v.addEventListener(ev, () => { clearTimeout(t); r(true) }, { once: true }); v.addEventListener('error', () => { clearTimeout(t); r(false) }, { once: true }) })
  try {
    const meta = once('loadedmetadata', 10_000)
    v.src = url
    v.load()
    if (!(await meta)) return { durationMs: 0, width: 0, height: 0 }
    if (!Number.isFinite(v.duration)) { const s = once('seeked', 5000); v.currentTime = 1e7; await s }   // MediaRecorder WebM: duration is only known after a far seek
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
  finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url) }
}

/** A video picked with "Import video" or shot with the phone's own camera app: same review / save / upload flow as a recording. */
export async function importVideo(file: File, source: 'import' | 'device camera'): Promise<void> {
  if (recorderStore.get().phase !== 'idle') { toast('Finish the current recording first.', 'info'); return }
  const st = settingsStore.get()
  if (source === 'device camera' && st.requireConsent && !consentStore.get()) { toast('Tick the recording-consent box first.', 'info'); return }
  const ext = (/\.([a-z0-9]{2,4})$/i.exec(file.name)?.[1] ?? '').toLowerCase()
  const mime = (file.type || EXT_MIME[ext] || '').split(';')[0].trim()
  if (!/^video\//.test(mime)) { toast('That file is not a video.', 'err'); return }
  if (!file.size) { toast('That video is empty (0 bytes) - nothing to import.', 'err'); return }
  stopPreview()
  set({ phase: 'stopping', error: null, result: null, monitor: null, elapsedMs: 0, mode: 'camera' })
  const info = await probeVideo(file)
  if (!info.width && !info.durationMs) log(`${source}: the browser cannot decode this file - importing it anyway (playback may not work here)`)
  const blob = file.type === mime ? file : file.slice(0, file.size, mime)
  log(`${source}: ${file.name || 'video'}, ${file.size} bytes, ${mime}, ${Math.round(info.durationMs / 1000)} s, ${info.width}x${info.height}`)
  consentStore.set(false)
  set({ phase: 'review', elapsedMs: info.durationMs, result: { blob, mime, ext: ext && EXT_MIME[ext] ? ext : /mp4/.test(mime) ? 'mp4' : /quicktime/.test(mime) ? 'mov' : /webm/.test(mime) ? 'webm' : 'mp4', durationMs: info.durationMs, thumb: info.thumb, width: info.width, height: info.height, bookmarks: [], transcript: [], createdAt: new Date(file.lastModified && source === 'import' ? Math.min(file.lastModified, Date.now()) : Date.now()).toISOString() } })
}

/** A finished recording handed over by the capture pop-out window. */
export function acceptResult(r: RecResult, pipeline: string) {
  log(`rec: result received from the pop-out window - ${Math.round(r.durationMs / 1000)} s, ${r.blob.size} bytes, ${r.mime}`)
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

/** Opens the app outside the Power Apps host frame (a top-level window is allowed to use camera, microphone and screen capture). */
export function openStandalone() {
  const w = window.open(window.location.href, '_blank', 'noopener')
  if (!w) toast('The browser blocked the new window. Allow pop-ups for this site and try again.', 'err')
}
