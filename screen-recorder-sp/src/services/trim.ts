/**
 * Trim before saving. Browsers cannot cut a recording losslessly without a muxer library, so the selected range is
 * played back once and re-encoded (canvas + WebAudio + MediaRecorder). That takes as long as the kept part lasts.
 */
import { log } from '../lib/oplog'
import { MIME_CANDIDATES } from './recorder'

const once = (v: HTMLVideoElement, ev: string, ms: number) => new Promise<boolean>((r) => {
  const t = setTimeout(() => r(false), ms)
  v.addEventListener(ev, () => { clearTimeout(t); r(true) }, { once: true })
  v.addEventListener('error', () => { clearTimeout(t); r(false) }, { once: true })
})
async function open(blob: Blob, muted: boolean): Promise<{ v: HTMLVideoElement; close: () => void } | null> {
  const url = URL.createObjectURL(blob)
  const v = document.createElement('video')
  v.muted = muted; v.playsInline = true; v.preload = 'auto'
  const close = () => { try { v.pause() } catch { /* ignore */ } v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url) }
  const meta = once(v, 'loadedmetadata', 10_000)
  v.src = url
  if (!(await meta)) { close(); return null }
  if (!Number.isFinite(v.duration)) { const s = once(v, 'seeked', 5000); v.currentTime = 1e101; await s }
  return { v, close }
}
async function seek(v: HTMLVideoElement, sec: number) {
  const s = once(v, 'seeked', 4000)
  v.currentTime = sec
  await s
}

/** Small frames spread over the recording, for the trim timeline. */
export async function frameStrip(blob: Blob, durationMs: number, count: number): Promise<string[]> {
  const o = await open(blob, true)
  if (!o) return []
  const out: string[] = []
  try {
    const { v } = o
    if (!v.videoWidth) return []
    const c = document.createElement('canvas')
    c.height = 54; c.width = Math.max(24, Math.round((54 * v.videoWidth) / v.videoHeight))
    const ctx = c.getContext('2d')!
    const dur = Math.max(0.2, durationMs / 1000)
    for (let i = 0; i < count; i++) {
      await seek(v, Math.min(dur - 0.05, (dur * (i + 0.5)) / count))
      ctx.drawImage(v, 0, 0, c.width, c.height)
      out.push(c.toDataURL('image/jpeg', 0.55))
    }
  } catch { /* partial strip is fine */ }
  finally { o.close() }
  return out
}

export interface Trimmed { blob: Blob; mime: string; ext: string; durationMs: number; thumb?: string; width: number; height: number }
export interface TrimJob { promise: Promise<Trimmed>; cancel: () => void }

/** Re-encodes [startMs, endMs] of `blob`. Must be started from a click (it plays the video with sound routed into the encoder). */
export function trimVideo(blob: Blob, startMs: number, endMs: number, bps: number, onProgress: (p: number) => void): TrimJob {
  let cancelled = false
  let finish: (() => void) | null = null
  const promise = (async (): Promise<Trimmed> => {
    const o = await open(blob, false)
    if (!o) throw new Error('The recording could not be opened for trimming')
    const { v } = o
    let ac: AudioContext | null = null
    let timer = 0
    try {
      if (!v.videoWidth) throw new Error('The recording has no video picture to trim')
      const c = document.createElement('canvas')
      c.width = v.videoWidth; c.height = v.videoHeight
      const ctx = c.getContext('2d')!
      await seek(v, startMs / 1000)
      ctx.drawImage(v, 0, 0)
      const tracks: MediaStreamTrack[] = [c.captureStream(30).getVideoTracks()[0]]
      try {
        ac = new AudioContext()
        if (ac.state === 'suspended') await ac.resume().catch(() => undefined)
        const dest = ac.createMediaStreamDestination()
        ac.createMediaElementSource(v).connect(dest)           // sound goes to the encoder only, not to the speakers
        const at = dest.stream.getAudioTracks()[0]
        if (at) tracks.push(at)
      } catch (e) { v.muted = true; log(`trim: audio could not be routed (${String(e)}) - trimming the picture only`) }
      const mime = MIME_CANDIDATES.find((m) => { try { return MediaRecorder.isTypeSupported(m) } catch { return false } }) ?? ''
      const rec = new MediaRecorder(new MediaStream(tracks), { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: bps, audioBitsPerSecond: 128_000 })
      const chunks: Blob[] = []
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
      const stopped = new Promise<void>((r) => { rec.onstop = () => r() })
      let thumb: string | undefined
      const total = Math.max(1, endMs - startMs)
      const done = new Promise<void>((resolve) => {
        finish = resolve
        v.addEventListener('ended', () => resolve(), { once: true })
        v.addEventListener('error', () => resolve(), { once: true })
        timer = window.setInterval(() => {
          ctx.drawImage(v, 0, 0)
          const at = v.currentTime * 1000
          onProgress(Math.max(0, Math.min(1, (at - startMs) / total)))
          if (!thumb && at - startMs > Math.min(800, total / 2)) {
            const t = document.createElement('canvas')
            t.width = 320; t.height = Math.max(1, Math.round((320 * c.height) / c.width))
            t.getContext('2d')!.drawImage(c, 0, 0, t.width, t.height)
            thumb = t.toDataURL('image/jpeg', 0.72)
          }
          if (at >= endMs - 15 || cancelled) resolve()
        }, 33)
      })
      rec.start(1000)
      const t0 = performance.now()
      await v.play()
      await done
      v.pause()
      const durationMs = Math.round(Math.min(total, performance.now() - t0))
      try { rec.requestData() } catch { /* ignore */ }
      rec.stop()
      await Promise.race([stopped, new Promise((r) => setTimeout(r, 5000))])
      tracks.forEach((t) => t.stop())
      if (cancelled) throw new Error('cancelled')
      const base = ((rec.mimeType || mime || 'video/webm').split(';')[0]).trim()
      const out = new Blob(chunks, { type: base })
      if (!out.size) throw new Error('The browser encoder returned no data for the trimmed part')
      log(`trim: ${Math.round(startMs)}-${Math.round(endMs)} ms -> ${out.size} bytes, ${durationMs} ms, ${base}`)
      return { blob: out, mime: base, ext: /mp4/.test(base) ? 'mp4' : 'webm', durationMs, thumb, width: c.width, height: c.height }
    } finally {
      clearInterval(timer)
      o.close()
      if (ac) void ac.close().catch(() => undefined)
    }
  })()
  return { promise, cancel: () => { cancelled = true; finish?.() } }
}

/**
 * Joins the parts of one recording (a recorder had to be replaced mid-way) into a single file by playing them back
 * one after the other into a new encoder. Takes as long as the recording lasts; only needed in that rare case.
 */
export async function joinVideos(blobs: Blob[], bps: number): Promise<Trimmed> {
  const opened: Array<{ v: HTMLVideoElement; close: () => void }> = []
  let ac: AudioContext | null = null
  let timer = 0
  try {
    for (const b of blobs) { const o = await open(b, false); if (o && o.v.videoWidth) opened.push(o); else o?.close() }
    if (!opened.length) throw new Error('none of the parts can be opened')
    const c = document.createElement('canvas')
    c.width = opened[0].v.videoWidth; c.height = opened[0].v.videoHeight
    const ctx = c.getContext('2d')!
    const tracks: MediaStreamTrack[] = [c.captureStream(30).getVideoTracks()[0]]
    try {
      ac = new AudioContext()
      if (ac.state === 'suspended') await ac.resume().catch(() => undefined)
      const dest = ac.createMediaStreamDestination()
      for (const o of opened) ac.createMediaElementSource(o.v).connect(dest)
      const at = dest.stream.getAudioTracks()[0]
      if (at) tracks.push(at)
    } catch (e) { opened.forEach((o) => { o.v.muted = true }); log(`join: audio could not be routed (${String(e)})`) }
    // VP8 first: the joined file stays WebM like every other recording, and VP8 encodes fastest for a re-record.
    const mime = ['video/webm;codecs=vp8,opus', ...MIME_CANDIDATES].find((m) => { try { return MediaRecorder.isTypeSupported(m) } catch { return false } }) ?? ''
    const rec = new MediaRecorder(new MediaStream(tracks), { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: bps, audioBitsPerSecond: 128_000 })
    const chunks: Blob[] = []
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
    const stopped = new Promise<void>((r) => { rec.onstop = () => r() })
    let cur: HTMLVideoElement | null = null, thumb: string | undefined, total = 0
    timer = window.setInterval(() => { if (cur) { try { ctx.drawImage(cur, 0, 0, c.width, c.height) } catch { /* frame not ready */ } } }, 33)
    for (let i = 0; i < opened.length; i++) {
      const { v } = opened[i]
      await seek(v, 0)
      ctx.drawImage(v, 0, 0, c.width, c.height)
      cur = v
      if (i === 0) rec.start(1000); else rec.resume()
      const t0 = performance.now()
      const ended = once(v, 'ended', Math.max(15_000, (Number.isFinite(v.duration) ? v.duration : 0) * 1000 + 10_000))
      await v.play()
      await ended
      total += performance.now() - t0
      if (!thumb) { const t = document.createElement('canvas'); t.width = 320; t.height = Math.max(1, Math.round((320 * c.height) / c.width)); t.getContext('2d')!.drawImage(c, 0, 0, t.width, t.height); thumb = t.toDataURL('image/jpeg', 0.72) }
      if (i < opened.length - 1) rec.pause()
    }
    try { rec.requestData() } catch { /* ignore */ }
    rec.stop()
    await Promise.race([stopped, new Promise((r) => setTimeout(r, 5000))])
    tracks.forEach((t) => t.stop())
    const base = ((rec.mimeType || mime || 'video/webm').split(';')[0]).trim()
    const out = new Blob(chunks, { type: base })
    if (!out.size) throw new Error('the encoder returned no data')
    log(`join: ${opened.length} parts -> ${out.size} bytes, ${Math.round(total)} ms, ${base}`)
    return { blob: out, mime: base, ext: /mp4/.test(base) ? 'mp4' : 'webm', durationMs: Math.round(total), thumb, width: c.width, height: c.height }
  } finally {
    clearInterval(timer)
    opened.forEach((o) => o.close())
    if (ac) void ac.close().catch(() => undefined)
  }
}
