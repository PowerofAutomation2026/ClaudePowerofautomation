/** Animated GIF of a short part of a recording, encoded in the browser (gifenc, MIT). Nothing is uploaded. */
import { GIFEncoder, applyPalette, quantize } from 'gifenc'
import { loadVideo } from '../lib/media'
import { log } from '../lib/oplog'

const once = (v: HTMLVideoElement, ev: string, ms: number) => new Promise<boolean>((r) => {
  const t = setTimeout(() => r(false), ms)
  v.addEventListener(ev, () => { clearTimeout(t); r(true) }, { once: true })
  v.addEventListener('error', () => { clearTimeout(t); r(false) }, { once: true })
})
export interface GifJob { promise: Promise<Blob>; cancel: () => void }
/** `startMs`..`startMs + lengthMs` of `blob` as a GIF, `fps` frames a second, at most `maxW` pixels wide. */
export function exportGif(blob: Blob, startMs: number, lengthMs: number, onProgress: (p: number) => void, fps = 8, maxW = 480): GifJob {
  let cancelled = false
  const promise = (async () => {
    const v = document.createElement('video')
    v.muted = true; v.playsInline = true; v.preload = 'auto'
    let release = () => { /* nothing loaded yet */ }
    try {
      const loaded = await loadVideo(v, blob, 10_000)
      release = loaded.release
      if (!loaded.ok || !v.videoWidth) throw new Error('The recording could not be opened')
      if (!Number.isFinite(v.duration)) { const s = once(v, 'seeked', 5000); v.currentTime = 1e101; await s }
      const total = Number.isFinite(v.duration) ? v.duration * 1000 : startMs + lengthMs
      const from = Math.max(0, Math.min(startMs, Math.max(0, total - 500)))
      const len = Math.max(500, Math.min(lengthMs, total - from))
      const w = Math.min(maxW, v.videoWidth) & ~1, h = Math.max(2, Math.round((w * v.videoHeight) / v.videoWidth))
      const c = document.createElement('canvas')
      c.width = w; c.height = h
      const ctx = c.getContext('2d', { willReadFrequently: true })!
      const gif = GIFEncoder()
      const frames = Math.max(2, Math.round((len / 1000) * fps)), delay = Math.round(1000 / fps)
      for (let i = 0; i < frames; i++) {
        if (cancelled) throw new Error('cancelled')
        const s = once(v, 'seeked', 4000)
        v.currentTime = (from + (i * len) / frames) / 1000
        await s
        ctx.drawImage(v, 0, 0, w, h)
        const { data } = ctx.getImageData(0, 0, w, h)
        const palette = quantize(data, 256)
        gif.writeFrame(applyPalette(data, palette), w, h, { palette, delay })
        onProgress((i + 1) / frames)
        await new Promise((r) => setTimeout(r, 0))            // keep the page responsive
      }
      gif.finish()
      const out = new Blob([gif.bytes() as Uint8Array<ArrayBuffer>], { type: 'image/gif' })
      log(`gif: ${Math.round(from)}-${Math.round(from + len)} ms, ${frames} frames ${w}x${h} -> ${out.size} bytes`)
      return out
    } finally { release() }
  })()
  return { promise, cancel: () => { cancelled = true } }
}
