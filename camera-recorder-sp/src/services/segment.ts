/**
 * Background replacement for the Testimonial mode: person segmentation with MediaPipe (Apache-2.0), running entirely in
 * the browser. The program (WebAssembly) and the model are files of THIS app (dist/mediapipe) - nothing is fetched from
 * a CDN and no picture leaves the device. Where the host forbids WebAssembly or the files are missing, loading fails
 * and the Testimonial mode uses its Studio frame layout instead.
 */
import { log } from '../lib/oplog'
import { createStore } from '../lib/store'

export type SegState = 'idle' | 'loading' | 'ready' | 'unavailable'
export const segStore = createStore<{ state: SegState; why: string }>({ state: 'idle', why: '' })

/* eslint-disable @typescript-eslint/no-explicit-any */
let seg: any = null
let loading: Promise<boolean> | null = null
let mask: HTMLCanvasElement | null = null
let image: ImageData | null = null
let feed: HTMLCanvasElement | null = null
let lastAt = 0, lastTs = 0, errors = 0, cost = 0, every = 60, count = 0
/** Milliseconds one mask costs on this device (0 = not measured yet). */
export const maskCost = () => Math.round(cost)

const base = () => new URL('mediapipe/', document.baseURI).href
/** '' when this page may compile WebAssembly; otherwise why not (a Content-Security-Policy without 'wasm-unsafe-eval'). */
export function wasmBlocked(): string {
  try {
    if (typeof WebAssembly !== 'object') return 'WebAssembly is not available'
    new WebAssembly.Module(Uint8Array.of(0, 0x61, 0x73, 0x6d, 1, 0, 0, 0))
    return ''
  } catch (e) { return `WebAssembly is blocked here (${String((e as Error)?.message ?? e).slice(0, 120)})` }
}
const unavailable = (why: string) => { seg = null; mask = null; segStore.set({ state: 'unavailable', why }); log(`segmentation: not available - ${why}`); return false }

/** Loads the segmenter once. Resolves false (never throws) when it cannot run here. */
export function loadSegmenter(): Promise<boolean> {
  if (seg) return Promise.resolve(true)
  if (segStore.get().state === 'unavailable') return Promise.resolve(false)
  if (loading) return loading
  segStore.set({ state: 'loading', why: '' })
  const started = performance.now()
  loading = (async () => {
    const blocked = wasmBlocked()
    if (blocked) return unavailable(blocked)
    try {
      const run = (async () => {
        const mp = await import('@mediapipe/tasks-vision')
        return mp.ImageSegmenter.createFromOptions(
          { wasmLoaderPath: `${base()}wasm/vision_wasm_internal.js`, wasmBinaryPath: `${base()}wasm/vision_wasm_internal.wasm` },
          { baseOptions: { modelAssetPath: `${base()}selfie_segmenter.tflite`, delegate: 'CPU' }, runningMode: 'VIDEO', outputCategoryMask: false, outputConfidenceMasks: true },
        )
      })()
      const made = await Promise.race([run, new Promise<null>((r) => setTimeout(() => r(null), 20_000))])
      if (!made) { void run.then((x) => x.close(), () => undefined); return unavailable('it did not load within 20 s') }
      seg = made; errors = 0
      segStore.set({ state: 'ready', why: '' })
      log(`segmentation: ready after ${Math.round(performance.now() - started)} ms (MediaPipe selfie segmenter, on this device)`)
      return true
    } catch (e) { return unavailable(String((e as Error)?.message ?? e).slice(0, 160)) }
  })()
  void loading.finally(() => { loading = null })
  return loading
}
export const segmenterReady = () => !!seg

/**
 * The person mask (alpha channel) of the current camera picture, or null when segmentation is not running.
 * Costs a few milliseconds; at most 15 masks per second are computed, the last one is reused in between.
 */
export function personMask(video: HTMLVideoElement, now: number): HTMLCanvasElement | null {
  if (!seg || !video.videoWidth || video.readyState < 2) return seg ? mask : null
  if (mask && now - lastAt < every) return mask
  lastAt = now
  try {
    const ts = Math.max(lastTs + 1, Math.round(now)); lastTs = ts
    // The model looks at 256 x 256 pixels: it gets a small copy of the picture, which is far cheaper than the full frame.
    const f = (feed ??= document.createElement('canvas'))
    const fw = 256, fh = Math.max(2, Math.round((256 * video.videoHeight) / video.videoWidth))
    if (f.width !== fw || f.height !== fh) { f.width = fw; f.height = fh }
    f.getContext('2d')!.drawImage(video, 0, 0, fw, fh)
    const t0 = performance.now()
    seg.segmentForVideo(f, ts, (res: any) => {
      const masks = res?.confidenceMasks
      const m = masks?.[masks.length - 1]
      if (!m) return
      const w = m.width as number, h = m.height as number
      const f = m.getAsFloat32Array() as Float32Array
      const c = (mask ??= document.createElement('canvas'))
      const fresh = c.width !== w || c.height !== h || !image
      if (fresh) { c.width = w; c.height = h; image = new ImageData(w, h) }
      const d = image!.data
      for (let i = 0, j = 3; i < f.length; i++, j += 4) {
        const a = f[i] <= 0.42 ? 0 : f[i] >= 0.72 ? 255 : ((f[i] - 0.42) / 0.3) * 255
        d[j] = fresh ? a : d[j] * 0.35 + a * 0.65        // a little smoothing over time: calmer edges
      }
      c.getContext('2d')!.putImageData(image!, 0, 0)
    })
    errors = 0
    // slow devices compute fewer masks per second instead of holding the recording back
    cost = cost ? cost * 0.8 + (performance.now() - t0) * 0.2 : performance.now() - t0
    every = Math.max(60, Math.min(260, cost * 3))
    if (++count === 30) log(`segmentation: about ${Math.round(cost)} ms per mask, one every ${Math.round(every)} ms`)
  } catch (e) {
    if (++errors >= 3) unavailable(`it stopped working (${String((e as Error)?.message ?? e).slice(0, 120)})`)
  }
  return mask
}
