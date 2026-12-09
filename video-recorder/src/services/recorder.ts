/**
 * Recording engine. Lives outside React so a recording keeps running while you browse the app.
 *
 *  - Camera only / screen only (no watermark): the raw capture track is recorded directly.
 *  - Screen + camera, or any mode with the watermark: frames are composited on a canvas and
 *    `canvas.captureStream(30)` is recorded. The draw loop is driven by a Web Worker ticker so it keeps
 *    running when the tab is in the background (page timers are throttled, worker timers are not).
 *  - Microphone and system/tab audio are mixed with WebAudio into one track.
 */
import { QUALITY, type Corner, type Mode } from '../types'
import { stamp } from '../lib/format'
import { log } from '../lib/oplog'
import { optionsStore, settingsStore } from '../lib/settings'
import { createStore } from '../lib/store'
import { toast } from '../lib/toast'
import { displayUser } from './library'

export type Phase = 'idle' | 'starting' | 'countdown' | 'recording' | 'paused' | 'stopping' | 'review'
export interface RecError { title: string; message: string; iframe: boolean }
export interface RecResult { blob: Blob; mime: string; ext: string; durationMs: number; thumb?: string; width: number; height: number; createdAt: string }
export interface RecorderState {
  phase: Phase
  count: number
  elapsedMs: number
  error: RecError | null
  micMuted: boolean
  hasMic: boolean
  monitor: MediaStream | null   // live picture of what is being recorded
  result: RecResult | null
  mode: Mode
}
export const recorderStore = createStore<RecorderState>({ phase: 'idle', count: 0, elapsedMs: 0, error: null, micMuted: false, hasMic: false, monitor: null, result: null, mode: 'both' })
const set = (p: Partial<RecorderState>) => recorderStore.set((s) => ({ ...s, ...p }))

/** Consent tick for the "Require recording consent" setting (per session, reset after each recording). */
export const consentStore = createStore(false)

export interface DeviceState { cams: MediaDeviceInfo[]; mics: MediaDeviceInfo[] }
export const devicesStore = createStore<DeviceState>({ cams: [], mics: [] })
export interface PreviewState { stream: MediaStream | null; error: RecError | null; busy: boolean }
export const previewStore = createStore<PreviewState>({ stream: null, error: null, busy: false })

export const MIME_CANDIDATES = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
export const pickMime = (): string => {
  if (typeof MediaRecorder === 'undefined') return ''
  return MIME_CANDIDATES.find((m) => { try { return MediaRecorder.isTypeSupported(m) } catch { return false } }) ?? ''
}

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
export const openStandalone = () => { window.open(window.location.href, '_blank', 'noopener,popup=yes,width=1440,height=900') }

// ------------------------------------------------------------------ friendly errors
type Step = 'screen' | 'camera' | 'microphone'
function friendly(e: unknown, step: Step): RecError {
  const name = (e as DOMException)?.name ?? ''
  const raw = String((e as Error)?.message ?? e)
  const feature = step === 'screen' ? 'display-capture' : step
  const blockedByFrame = inIframe && (policyAllows(feature) === false || /permissions? policy|feature policy|not allowed by the user agent or the platform in the current context/i.test(raw))
  log(`${step} capture failed: ${name} ${raw}`)
  if (blockedByFrame || (inIframe && name === 'SecurityError')) {
    return { iframe: true, title: 'The Power Apps frame is blocking device access',
      message: `This app is running inside the Power Apps host frame, and that frame does not pass ${step === 'screen' ? 'screen-capture' : step} permission through to embedded apps. Open the app in its own window to record.` }
  }
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    if (step === 'screen') return { iframe: inIframe, title: 'Screen sharing was not started',
      message: `You closed the share dialog or the browser blocked it. Press Record again and choose a screen, window or tab.${inIframe ? ' If no share dialog appeared at all, the Power Apps host frame may be blocking screen capture - open the app in its own window.' : ''}` }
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

// ------------------------------------------------------------------ background-safe ticker
function makeTicker(fps: number, onTick: () => void): () => void {
  try {
    const src = `let t=null;onmessage=function(e){if(e.data==='stop'){clearInterval(t);close()}else{clearInterval(t);t=setInterval(function(){postMessage(0)},e.data)}}`
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))
    const w = new Worker(url)
    w.onmessage = onTick
    w.postMessage(Math.round(1000 / fps))
    return () => { try { w.postMessage('stop'); w.terminate() } catch { /* ignore */ } URL.revokeObjectURL(url) }
  } catch (e) {
    log(`worker ticker unavailable (${String(e)}) - falling back to a page timer (pauses in background tabs)`)
    const t = window.setInterval(onTick, Math.round(1000 / fps))
    return () => window.clearInterval(t)
  }
}

// ------------------------------------------------------------------ session
interface Session {
  mode: Mode
  screen: MediaStream | null
  cam: MediaStream | null
  mic: MediaStream | null
  audioCtx: AudioContext | null
  micGain: GainNode | null
  canvas: HTMLCanvasElement | null
  screenEl: HTMLVideoElement | null
  camEl: HTMLVideoElement | null
  output: MediaStream | null
  recorder: MediaRecorder | null
  chunks: Blob[]
  mime: string
  stopTicker: (() => void) | null
  acc: number            // ms recorded before the current segment
  segStart: number       // performance.now() when the current segment started (0 while paused)
  thumb?: string
  cancelled: boolean
  width: number
  height: number
  ticks: number
}
let session: Session | null = null

const videoEl = (stream: MediaStream): HTMLVideoElement => {
  const v = document.createElement('video')
  v.muted = true; v.playsInline = true; v.autoplay = true; v.setAttribute('playsinline', ''); v.srcObject = stream
  void v.play().catch(() => undefined)
  return v
}
const elapsed = (s: Session) => s.acc + (s.segStart ? performance.now() - s.segStart : 0)

function drawCover(ctx: CanvasRenderingContext2D, v: HTMLVideoElement, x: number, y: number, w: number, h: number, mirror = false) {
  const vw = v.videoWidth, vh = v.videoHeight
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

function draw(s: Session, corner: Corner, watermark: string | null) {
  const c = s.canvas
  const ctx = c?.getContext('2d')
  if (!c || !ctx) return
  const W = c.width, H = c.height
  ctx.fillStyle = '#0b0d14'
  ctx.fillRect(0, 0, W, H)
  if (s.screenEl) drawContain(ctx, s.screenEl, W, H)
  else if (s.camEl) drawCover(ctx, s.camEl, 0, 0, W, H)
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
    drawCover(ctx, s.camEl, x, y, d, d, true)
    ctx.restore()
    ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2 - 1.5, 0, Math.PI * 2)
    ctx.lineWidth = Math.max(3, H * 0.005); ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.stroke()
  }
  if (watermark) {
    const text = `${watermark} · ${stamp(new Date())}`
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
    const sw = src instanceof HTMLCanvasElement ? src.width : src.videoWidth
    const sh = src instanceof HTMLCanvasElement ? src.height : src.videoHeight
    if (!sw || !sh) return undefined
    const c = document.createElement('canvas')
    c.width = 320; c.height = Math.round((320 * sh) / sw)
    c.getContext('2d')!.drawImage(src, 0, 0, c.width, c.height)
    s.width = sw; s.height = sh
    return c.toDataURL('image/jpeg', 0.72)
  } catch { return undefined }
}

function teardown(s: Session) {
  s.stopTicker?.()
  stopStream(s.output); stopStream(s.screen); stopStream(s.cam); stopStream(s.mic)
  for (const v of [s.screenEl, s.camEl]) if (v) { v.pause(); v.srcObject = null }
  detachMeter()
  if (s.audioCtx) void s.audioCtx.close().catch(() => undefined)
  if (session === s) session = null
}

function fail(s: Session, err: RecError) {
  teardown(s)
  set({ phase: 'idle', error: err, monitor: null, count: 0, elapsedMs: 0 })
}

/** Starts a recording with the current options. Must be called from a user gesture (click / key press). */
export async function startRecording(): Promise<void> {
  if (recorderStore.get().phase !== 'idle' || session) return
  const o = { ...optionsStore.get(), mode: effectiveMode(optionsStore.get().mode) }
  const st = settingsStore.get()
  if (st.requireConsent && !consentStore.get()) { toast('Tick the recording-consent box first.', 'info'); return }
  if (!canCamera || typeof MediaRecorder === 'undefined') {
    set({ error: { iframe: inIframe, title: 'Live recording is not supported here', message: isMobile ? 'This app view cannot record directly. Use "Record with device camera" or "Import video" instead - the video goes through the same review, save and upload steps.' : 'This browser does not offer MediaRecorder / media capture. Use a current Microsoft Edge or Chrome over HTTPS, or import a video file.' } })
    return
  }
  const mime = pickMime()
  const q = QUALITY[o.quality]
  stopPreview()
  const s: Session = { mode: o.mode, screen: null, cam: null, mic: null, audioCtx: null, micGain: null, canvas: null, screenEl: null, camEl: null, output: null, recorder: null, chunks: [], mime, stopTicker: null, acc: 0, segStart: 0, cancelled: false, width: q.w, height: q.h, ticks: 0 }
  session = s
  set({ phase: 'starting', error: null, result: null, elapsedMs: 0, count: 0, mode: o.mode, micMuted: false, hasMic: false })

  // 1. capture
  let step: Step = 'screen'
  try {
    if (o.mode !== 'camera') {
      if (!navigator.mediaDevices.getDisplayMedia) throw new DOMException('Screen capture is not available in this browser', 'NotSupportedError')
      s.screen = await navigator.mediaDevices.getDisplayMedia({ video: { width: { ideal: q.w }, height: { ideal: q.h }, frameRate: { ideal: 30 } }, audio: o.systemAudio })
    }
    if (o.mode !== 'screen') {
      step = 'camera'
      s.cam = o.mode === 'both' ? await getCam(o.cameraId, 640, 480) : await getCam(o.cameraId, q.w, q.h)
    }
  } catch (e) {
    if (s.cancelled) { teardown(s); return }
    fail(s, friendly(e, step)); return
  }
  if (o.micOn) {
    try { s.mic = await getMic(o.micId) }
    catch (e) { const f = friendly(e, 'microphone'); toast(`Recording without microphone - ${f.title.toLowerCase()}. ${f.message}`, 'err') }
  }
  if (s.cancelled) { teardown(s); return }
  void refreshDevices()

  try {
    // 2. audio: mic (+ meter, + live mute) and system/tab audio mixed into one track
    const sysAudio = s.screen?.getAudioTracks().length ? s.screen : null
    let audioTrack: MediaStreamTrack | null = null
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
      audioTrack = dest.stream.getAudioTracks()[0] ?? null
    }

    // 3. video: raw track, or canvas composite
    const watermark = st.watermark ? displayUser().name : null
    const needCanvas = o.mode === 'both' || !!watermark
    let videoTrack: MediaStreamTrack
    if (s.screen) s.screenEl = videoEl(s.screen)
    if (s.cam) s.camEl = videoEl(s.cam)
    if (needCanvas) {
      const c = (s.canvas = document.createElement('canvas'))
      c.width = q.w; c.height = q.h
      if (o.mode === 'camera' && s.camEl) {
        // Follow the camera's real shape (portrait on a phone held upright) instead of forcing 16:9.
        const v = s.camEl
        if (!v.videoWidth) await new Promise<void>((r) => { const t = setTimeout(r, 2500); v.addEventListener('loadedmetadata', () => { clearTimeout(t); r() }, { once: true }) })
        if (v.videoWidth && v.videoHeight) {
          const k = Math.min(1, Math.max(q.w, q.h) / Math.max(v.videoWidth, v.videoHeight))
          c.width = Math.round((v.videoWidth * k) / 2) * 2; c.height = Math.round((v.videoHeight * k) / 2) * 2
        }
      }
      s.width = c.width; s.height = c.height
      draw(s, o.corner, watermark)
      videoTrack = c.captureStream(30).getVideoTracks()[0]
    } else {
      videoTrack = (s.screen ?? s.cam)!.getVideoTracks()[0]
      const set_ = videoTrack.getSettings()
      s.width = set_.width ?? q.w; s.height = set_.height ?? q.h
    }
    s.output = new MediaStream(audioTrack ? [videoTrack, audioTrack] : [videoTrack])

    // The user pressed "Stop sharing" in the browser bar, or the camera was unplugged.
    const onEnded = (what: string) => () => {
      if (session !== s) return
      const ph = recorderStore.get().phase
      if (ph === 'recording' || ph === 'paused') { toast(`${what} ended - recording stopped and kept.`, 'info'); void stopRecording() }
      else if (ph === 'starting' || ph === 'countdown') cancelRecording()
    }
    s.screen?.getVideoTracks()[0]?.addEventListener('ended', onEnded('Screen sharing'))
    s.cam?.getVideoTracks()[0]?.addEventListener('ended', onEnded('The camera'))

    // 4. one ticker drives compositing, the timer, the auto-stop and the thumbnail - also in background tabs
    const corner = () => optionsStore.get().corner
    s.stopTicker = makeTicker(30, () => {
      if (session !== s) return
      if (s.canvas) draw(s, corner(), watermark)
      if (++s.ticks % 6 !== 0) return
      const ph = recorderStore.get().phase
      if (ph !== 'recording' && ph !== 'paused') return
      const ms = elapsed(s)
      set({ elapsedMs: ms })
      if (!s.thumb && ms > 900) s.thumb = grabThumb(s)
      const max = settingsStore.get().maxMinutes
      if (max > 0 && ms >= max * 60_000 && ph === 'recording') { toast(`Maximum length of ${max} min reached - recording stopped.`, 'info'); void stopRecording() }
    })
    set({ monitor: new MediaStream([videoTrack]), hasMic: !!s.mic })

    // 5. countdown
    if (st.countdown) {
      for (let n = 3; n >= 1; n--) {
        set({ phase: 'countdown', count: n })
        await new Promise((r) => setTimeout(r, 1000))
        if (s.cancelled || session !== s) return
      }
    }

    // 6. record
    const rec = (s.recorder = new MediaRecorder(s.output, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: q.bps, audioBitsPerSecond: 128_000 }))
    s.mime = rec.mimeType || mime || 'video/webm'
    rec.ondataavailable = (ev) => { if (ev.data && ev.data.size) s.chunks.push(ev.data) }
    rec.onerror = (ev) => { log(`MediaRecorder error: ${String((ev as ErrorEvent).error ?? ev.type)}`); toast('The recorder reported an error - stopping and keeping what was captured.', 'err'); void stopRecording() }
    rec.onstop = () => finalize(s)
    rec.start(1000)
    s.segStart = performance.now()
    log(`recording started: ${o.mode}, ${q.w}x${q.h}, ${Math.round(q.bps / 1000)} kbps, ${s.mime}, ${needCanvas ? 'canvas composite' : 'raw track'}${audioTrack ? ', audio' : ', no audio'}`)
    set({ phase: 'recording', count: 0 })
  } catch (e) {
    log(`could not start recorder: ${String(e)}`)
    fail(s, { iframe: false, title: 'Could not start recording', message: String((e as Error)?.message ?? e) })
  }
}

function finalize(s: Session) {
  const durationMs = Math.round(elapsed(s))
  if (!s.thumb) s.thumb = grabThumb(s)
  const base = (s.mime.split(';')[0] || 'video/webm').trim()
  const blob = new Blob(s.chunks, { type: base })
  const width = s.width, height = s.height, thumb = s.thumb
  teardown(s)
  consentStore.set(false)
  if (s.cancelled) { set({ phase: 'idle', monitor: null, elapsedMs: 0 }); return }
  if (!blob.size) { set({ phase: 'idle', monitor: null, elapsedMs: 0, error: { iframe: false, title: 'Nothing was recorded', message: 'The recorder produced no data. Try again, and keep the recording running for at least a second.' } }); return }
  log(`recording finished: ${Math.round(durationMs / 1000)} s, ${blob.size} bytes, ${base}`)
  set({ phase: 'review', monitor: null, elapsedMs: durationMs, result: { blob, mime: base, ext: /mp4/.test(base) ? 'mp4' : 'webm', durationMs, thumb, width, height, createdAt: new Date().toISOString() } })
}

export function togglePause() {
  const s = session
  const ph = recorderStore.get().phase
  if (!s?.recorder) return
  if (ph === 'recording') {
    s.recorder.pause()
    s.acc += performance.now() - s.segStart; s.segStart = 0
    set({ phase: 'paused', elapsedMs: s.acc })
  } else if (ph === 'paused') {
    s.recorder.resume()
    s.segStart = performance.now()
    set({ phase: 'recording' })
  }
}

export async function stopRecording(): Promise<void> {
  const s = session
  const ph = recorderStore.get().phase
  if (!s || (ph !== 'recording' && ph !== 'paused')) return
  if (s.segStart) { s.acc += performance.now() - s.segStart; s.segStart = 0 }
  if (!s.thumb) s.thumb = grabThumb(s)
  set({ phase: 'stopping', elapsedMs: s.acc })
  try { if (s.recorder && s.recorder.state !== 'inactive') s.recorder.stop(); else finalize(s) }
  catch { finalize(s) }
}

/** Abort while starting / counting down (nothing is kept). */
export function cancelRecording() {
  const s = session
  if (!s) return
  s.cancelled = true
  const ph = recorderStore.get().phase
  if (ph === 'recording' || ph === 'paused') { try { s.recorder?.stop() } catch { finalize(s) } return }
  teardown(s)
  set({ phase: 'idle', monitor: null, count: 0, elapsedMs: 0 })
}

export function toggleMic() {
  const s = session
  if (!s?.micGain) return
  const muted = !recorderStore.get().micMuted
  s.micGain.gain.value = muted ? 0 : 1
  set({ micMuted: muted })
}

/** Leaves the review screen (after Save or Discard). */
// ------------------------------------------------------------------ import / device camera fallback
const EXT_MIME: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', '3gp': 'video/3gpp', avi: 'video/x-msvideo' }

/** Reads duration, size and a thumbnail (from a seeked frame) of a video file. Never throws: unknown values stay 0 / undefined. */
async function probeVideo(blob: Blob): Promise<{ durationMs: number; width: number; height: number; thumb?: string }> {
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
  if (!file.size) { toast('That video is empty.', 'err'); return }
  stopPreview()
  set({ phase: 'stopping', error: null, result: null, monitor: null, elapsedMs: 0, mode: 'camera' })
  const info = await probeVideo(file)
  const blob = file.type === mime ? file : file.slice(0, file.size, mime)
  log(`${source}: ${file.name || 'video'}, ${file.size} bytes, ${mime}, ${Math.round(info.durationMs / 1000)} s, ${info.width}x${info.height}`)
  consentStore.set(false)
  set({ phase: 'review', elapsedMs: info.durationMs, result: { blob, mime, ext: ext && EXT_MIME[ext] ? ext : /mp4/.test(mime) ? 'mp4' : /quicktime/.test(mime) ? 'mov' : /webm/.test(mime) ? 'webm' : 'mp4', durationMs: info.durationMs, thumb: info.thumb, width: info.width, height: info.height, createdAt: new Date(file.lastModified && source === 'import' ? Math.min(file.lastModified, Date.now()) : Date.now()).toISOString() } })
}

export function clearResult() { set({ phase: 'idle', result: null, elapsedMs: 0, error: null }) }
export const clearRecError = () => set({ error: null })

// Closing the tab while recording would lose the take.
window.addEventListener('beforeunload', (e) => {
  const ph = recorderStore.get().phase
  if (ph === 'recording' || ph === 'paused' || ph === 'review') { e.preventDefault(); e.returnValue = '' }
})
