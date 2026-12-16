/**
 * How a recording (a Blob) is handed to a <video> element.
 *
 * Normally that is a blob: object URL. A host page can forbid blob: media with its Content Security Policy
 * (media-src without blob:). The element then fails with an error and nothing plays - in the review preview,
 * in the silent playability check and in the library player alike. In that case the same bytes are handed over
 * as a data: URL instead. Which way is in use is shown in Diagnostics.
 *
 * No app imports on purpose (only the log): used by the recorder, the trimmer, the GIF export and the player.
 */
import { log } from './oplog'
import { createStore } from './store'

export interface MediaPolicy { blobBlocked: boolean; detail: string }
export const mediaPolicy = createStore<MediaPolicy>({ blobBlocked: false, detail: 'blob: URLs (not blocked so far)' })
const block = (detail: string) => { if (!mediaPolicy.get().blobBlocked) { mediaPolicy.set({ blobBlocked: true, detail }); log(`playback: ${detail}`) } }
try {
  document.addEventListener('securitypolicyviolation', (e) => {
    const dir = e.effectiveDirective || e.violatedDirective || ''
    if (/media-src|default-src/.test(dir) && /^blob/i.test(e.blockedURI || '')) block(`the page policy (${dir}) blocks blob: media - videos are handed to the player as data: URLs`)
  })
} catch { /* no document */ }

/** data: URLs hold the whole file as text - fine for recordings, not for very large files. */
export const DATA_URL_MAX = 300 * 1024 * 1024
export const blobToDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const fr = new FileReader()
  fr.onload = () => resolve(String(fr.result))
  fr.onerror = () => reject(fr.error ?? new Error('The recording could not be read'))
  fr.readAsDataURL(blob)
})

export const hexHead = (u: Uint8Array, n = 16) => [...u.subarray(0, n)].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ')
/** The container, from the first bytes: MP4 (ftyp box) or WebM (EBML header). '' when it is neither. */
export function sniffVideo(u: Uint8Array): '' | 'video/mp4' | 'video/webm' {
  if (u.length >= 4 && u[0] === 0x1a && u[1] === 0x45 && u[2] === 0xdf && u[3] === 0xa3) return 'video/webm'
  if (u.length >= 8 && u[4] === 0x66 && u[5] === 0x74 && u[6] === 0x79 && u[7] === 0x70) return 'video/mp4'
  return ''
}
export const headOf = async (blob: Blob, n = 16) => new Uint8Array(await blob.slice(0, n).arrayBuffer())
/** `video/mp4;codecs=avc1` -> `video/mp4`; the first bytes win over what the record says. */
export async function typedVideo(blob: Blob, recorded = ''): Promise<Blob> {
  const want = sniffVideo(await headOf(blob)) || recorded.split(';')[0].trim() || blob.type.split(';')[0].trim() || 'video/webm'
  return blob.type === want ? blob : blob.slice(0, blob.size, want)
}

const waitMeta = (v: HTMLVideoElement, ms: number) => new Promise<boolean>((r) => {
  const done = (ok: boolean) => { clearTimeout(t); v.removeEventListener('loadedmetadata', yes); v.removeEventListener('error', no); r(ok) }
  const yes = () => done(true), no = () => done(false)
  const t = setTimeout(no, ms)
  v.addEventListener('loadedmetadata', yes); v.addEventListener('error', no)
})
/**
 * Loads `blob` into a detached <video>: blob: URL first, data: URL when that does not load.
 * Resolves once the metadata is there (ok) or neither way worked. Always call release().
 */
export async function loadVideo(v: HTMLVideoElement, blob: Blob, metaMs = 10_000): Promise<{ ok: boolean; via: 'blob' | 'data' | ''; release: () => void }> {
  let url = ''
  const release = () => { try { v.pause() } catch { /* ignore */ } try { v.removeAttribute('src'); v.load() } catch { /* ignore */ } if (url) URL.revokeObjectURL(url) }
  if (!mediaPolicy.get().blobBlocked) {
    url = URL.createObjectURL(blob)
    const meta = waitMeta(v, metaMs)
    v.src = url
    try { v.load() } catch { /* ignore */ }
    if (await meta) return { ok: true, via: 'blob', release }
    URL.revokeObjectURL(url); url = ''
  }
  if (blob.size > DATA_URL_MAX) return { ok: false, via: '', release }
  try {
    const meta = waitMeta(v, metaMs)
    v.src = await blobToDataUrl(blob)
    try { v.load() } catch { /* ignore */ }
    if (await meta) { block('blob: media did not load but a data: URL did - videos are handed to the player as data: URLs'); return { ok: true, via: 'data', release } }
  } catch { /* unreadable */ }
  return { ok: false, via: '', release }
}
